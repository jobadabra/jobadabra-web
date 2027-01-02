// Filling a prepared job's form with the computer off (api/prepare-job.js /fill, shared/store/fill-run.js) with the real store behind it. Guard: privacy and money — without it a form is filled from
// an old CV, a private answer is kept on our server, or a stranger or a second press pays for another run.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import {AI, CODE, MADE, PDF, load, pressed, words} from './store-world.js';

const {runFill, relay} = await load('hosted/prepare/fill.mjs');
const {FILL_CALLS, FILL_DAY_JOBS, FRESH_MINUTES} = await load('shared/store/fill-run.js');
const {COUNTED} = await load('shared/store/move.js');
const JPEG = Buffer.from([0xff, 0xd8, 1, 2, 3]).toString('base64');
const FIELDS = [{label: 'Name', kind: 'text', required: true, value: 'Alex', state: 'saved', why: '', category: 'contact'}, {label: 'Disability', kind: 'text', required: false, value: 'none of your business', state: 'yours', why: '', category: 'demographic'}];
const filled = async () => ({state: 'filled', fields: FIELDS, picture: JPEG});

// A job whose answers, CV and letter the server has prepared.
async function ready() {
  const w = await pressed();
  await w.route('POST');
  await w.made(w.started[0]);
  assert.deepEqual(await w.route('GET'), [200, 'ready']);
  w.started.length = 0;
  return w;
}
const fill = (w, method = 'POST') => w.fill(method);

test('one press prepares and then fills in one run, with nobody pressing again', async () => {
  const w = await pressed();
  assert.equal((await w.fill('POST', {})).status, 401);
  assert.deepEqual([(await fill(w, 'GET')).state, (await fill(w)).state, (await fill(w)).state, (await fill(w, 'GET')).state, w.started.length], ['none', 'started', 'preparing', 'preparing', 1]);
  const send = body => w.call(w.started[0], body);
  const drafted = async () => { await send({action: 'read'}); await send({action: 'keep', kit: {cover_letter: 'I work on wards.', answers: []}}); return {ok: true}; };
  assert.equal((await drafted()).ok, true);
  assert.deepEqual(await send(MADE), {ok: true, next: 'fill', status: 200});
  assert.equal((await fill(w, 'GET')).state, 'filling');
  assert.deepEqual(await runFill(send, {review: filled}), {ok: true, state: 'filled'});
  assert.deepEqual([(await fill(w, 'GET')).state, w.started.length], ['filled', 1]);
});

test('a press while the job is only being prepared joins that run', async () => {
  const w = await pressed();
  await w.route('POST');
  assert.deepEqual([(await fill(w)).state, w.started.length], ['preparing', 1]);
  await w.answersDrafted(w.started[0]);
  assert.equal((await w.call(w.started[0], MADE)).next, 'fill');
});

test('a prepared job goes straight to its fill, once at a time', async () => {
  const done = await ready();
  assert.deepEqual([(await fill(done)).state, (await fill(done)).state, (await fill(done, 'GET')).state, done.started.length], ['started', 'filling', 'filling', 1]);
});

test('with the job\'s own CV or letter gone from our store, nothing is filled', async () => {
  const {dropFile} = await load('shared/store/files.js');
  for (const folder of ['cv/tailored', 'cover-letter/jobs']) {
    const w = await ready();
    const row = (await w.push([])).changes.find(each => each.table === 'files' && each.data.name.startsWith(`${folder}/`) && each.data.name.endsWith('.pdf'));
    await dropFile(w.env, 'acc_a', row.data.blob);
    await fill(w);
    assert.deepEqual([folder, (await w.call(w.started[0], {action: 'read'})).error], [folder, 'changed']);
  }
});

test('the finished CV and letter are given, only those made from what stands now', async () => {
  const w = await pressed();
  assert.equal((await w.documents()).state, 'none');
  await w.route('POST');
  await w.made(w.started[0]);
  const got = await w.documents();
  assert.deepEqual([got.state, got.letter, Buffer.from(got.cvPdf, 'base64').toString(), Buffer.from(got.letterPdf, 'base64').toString()], ['ready', 'Dear', 'tailored', 'letter']);
  assert.equal((await w.documents({})).status, 401);
  await w.posting('Days only now.', 'op-posting-2');
  assert.equal((await w.documents()).state, 'none');
});

test('what was filled is kept and shown, a private field without its value; a fresh one is not paid for twice', async t => {
  const w = await ready();
  await fill(w);
  let seen;
  assert.deepEqual(await runFill(body => w.call(w.started[0], body), {review: async options => { seen = options.batch; return filled(); }}), {ok: true, state: 'filled'});
  assert.deepEqual([seen.jobs[0].url, seen.jobs[0].letter, !!seen.jobs[0].cv, typeof seen.facts.profile], ['https://jobs.example/1', 'I work on wards.', true, 'string']);
  const shown = await fill(w, 'GET');
  assert.deepEqual([shown.state, shown.fields.map(each => each.value), shown.picture], ['filled', ['Alex', ''], JPEG]);
  assert.deepEqual([(await fill(w)).state, w.started.length], ['filled', 1]);
  t.mock.timers.enable({apis: ['Date'], now: Date.now() + (FRESH_MINUTES + 1) * 60000});   // clock: relative to this run, whose records are made now
  assert.deepEqual([(await fill(w)).state, w.started.length], ['started', 2]);
});

// The phone answers what the form was left waiting on: kept in the account's database, and the form is filled again with it.
const OPEN = [{label: 'Notice period', kind: 'text', required: true, value: '', state: 'missing', why: '', category: 'normal'}, {label: 'Team', kind: 'text', required: true, value: 'Core', state: 'guess', why: 'from your CV', category: 'normal'},
  {label: 'Disability', kind: 'text', required: false, value: '', state: 'yours', why: '', category: 'demographic'}, {label: 'Password', kind: 'text', required: true, value: '', state: 'yours', why: '', secret: true}];
const look = fields => async () => ({state: 'filled', fields, picture: JPEG});
async function waiting() {
  const w = await ready();
  await fill(w);
  await runFill(body => w.call(w.started[0], body), {review: look(OPEN)});
  return w;
}

test('the phone\'s answers are kept, the form is filled again with them, and what the person typed reads as theirs', async () => {
  const w = await waiting();
  assert.deepEqual([(await w.answer([{label: 'Notice period', value: 'One month'}, {label: 'Team', value: 'Core'}])).state, w.started.length], ['started', 2], 'a fresh fill does not hold it back');
  let seen;
  await runFill(body => w.call(w.started[1], body), {review: async options => { seen = options.batch.facts.standard; return {state: 'filled', picture: JPEG,
    fields: [{...OPEN[0], value: 'One month', state: 'guess'}, {...OPEN[1]}, OPEN[2]]}; }});
  assert.match(seen, /- Notice period: One month\n- Team: Core/);
  const shown = await fill(w, 'GET');
  assert.deepEqual(shown.fields.map(each => [each.value, each.state]), [['One month', 'saved'], ['Core', 'saved'], ['', 'yours']]);
  assert.deepEqual([(await fill(w)).state, w.started.length], ['filled', 2], 'filled with these answers: nothing is paid for again');
  // A second answer adds to the first; an emptied one is taken out.
  await w.answer([{label: 'Team', value: ''}]);
  await runFill(body => w.call(w.started[2], body), {review: async options => { seen = options.batch.facts.standard; return look(OPEN)(); }});
  assert.deepEqual([seen.includes('Notice period: One month'), seen.includes('- Team:')], [true, false]);
});

test('only a question of the kept form is answered, never a password, and never past a run or a missing fill', async () => {
  const early = await ready();
  assert.deepEqual(await early.answer([{label: 'Notice period', value: 'One month'}]), {status: 409, ok: false, error: 'not filled'});
  const w = await waiting();
  for (const answers of [[{label: 'Invented', value: 'x'}], [{label: 'Password', value: 'x'}]]) assert.equal((await w.answer(answers)).error, 'no such question');
  for (const answers of [[], 'x', [{label: 'Team', value: 3}], [{label: 'Team', value: 'x'.repeat(4001)}]]) assert.equal((await w.answer(answers)).error, 'bad body');
  assert.equal((await w.answer([{label: 'Team', value: 'x'}], {})).status, 401);
  assert.equal(w.started.length, 1);
  await w.answer([{label: 'Team', value: 'Platform'}]);
  assert.equal((await w.answer([{label: 'Team', value: 'Core'}])).error, 'busy');
  assert.equal((await w.names()).filter(name => name.endsWith('answers.json')).length, 1);
});

test('a yes taken back stops the run, and the day has a limit of calls per fill', async () => {
  const standIn = {run: async () => ({response: 'ok', usage: {prompt_tokens: 1, completion_tokens: 1}})};
  const w = await ready();
  w.env.AI = standIn;
  await fill(w);
  for (let i = 0; i < FILL_CALLS; i++) { const got = await w.call(w.started[0], {...AI, step: 'ready-night'}); assert.equal(got.ok, true, `call ${i} ${got.error}`); }
  assert.equal((await w.call(w.started[0], {...AI, step: 'ready-night'})).error, 'daily limit');
  await w.takeBack();
  assert.equal((await w.call(w.started[0], {action: 'read'})).error, 'no consent');
  assert.equal((await fill(w, 'GET')).error, 'no consent');
});

test('a form the AI could not finish never reads as filled, and may be pressed again at once', async () => {
  const w = await ready();
  w.env.AI = {run: async () => { throw new Error('down'); }};
  await fill(w);
  const out = await runFill(body => w.call(w.started[0], body), {review: async ({fetchImpl, site}) => { await fetchImpl(`${site}/api/ready/ai`, {body: JSON.stringify({messages: [{role: 'user', content: 'Invented.'}]})}); return filled(); }});
  assert.deepEqual(out, {ok: true, state: 'no-answers'});
  assert.equal((await fill(w, 'GET')).state, 'no-answers');
  assert.equal((await fill(w)).state, 'started');
});

test('a page that says you already applied is kept with its picture and not filled again at once', async () => {
  const w = await ready();
  await fill(w);
  await runFill(body => w.call(w.started[0], body), {review: async () => ({state: 'already-applied', fields: [], picture: JPEG})});
  const shown = await fill(w);
  assert.deepEqual([shown.state, shown.picture, w.started.length], ['already-applied', JPEG, 1]);
});

test('the filler reaches nothing but the run\'s own AI', async () => {
  const asked = [];
  const go = relay(async body => { asked.push(body.action); return {ok: true, message: {id: 'm'}}; });
  assert.equal((await go('https://relay.invalid/api/ready/batch')).status, 404);
  assert.deepEqual([await (await go('https://relay.invalid/api/ready/ai', {body: '{"messages":[]}'})).json(), asked], [{id: 'm'}, ['ai']]);
  assert.equal(FILL_DAY_JOBS, 5);
});

test('the container goes on to fill in the same run when the site says so, and closes its first browser before', async () => {
  const {server} = await load('hosted/prepare/main.mjs');
  const did = [];
  let done;
  const ended = new Promise(resolve => { done = resolve; });
  const http = server({allowed: /^https:/, open: async () => ({BrowserWindow: null, close: async () => did.push('closed')}), run: async () => { did.push('prepare'); return {ok: true, next: 'fill'}; },
    fill: async () => { did.push('fill'); return {ok: true, state: 'filled'}; }, finished: done});
  await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
  const reply = await fetch(`http://127.0.0.1:${http.address().port}/run`, {method: 'POST', body: JSON.stringify({token: 't', site: 'https://jobs.example'})});
  assert.deepEqual([reply.status, await ended, did], [202, {ok: true, state: 'filled'}, ['prepare', 'closed', 'fill']]);
  http.close();
});

test('with the day\'s fills used up, an answer is refused and not kept', async () => {
  const w = await waiting();
  const taken = ['a', 'b', 'c', 'd', 'e'];
  assert.equal(taken.length, FILL_DAY_JOBS);
  const {sql} = w.stores.get([...w.stores.keys()][0]), day = new Date().toISOString().slice(0, 10);   // clock: relative to the run under test, which counts today's fills
  sql.exec('DELETE FROM fill_days');
  for (const code of taken) sql.exec('INSERT INTO fill_days (day, job) VALUES (?, ?)', day, code);
  assert.equal((await w.answer([{label: 'Team', value: 'Core'}])).error, 'daily limit');
  assert.equal((await w.names()).filter(name => name.endsWith('answers.json')).length, 0);
});

test('a declaration of fact, a legal or a private question, or one whose kind the run did not say, is told as private, with no value', async () => {
  const w = await ready();
  await fill(w);
  const row = (label, state, category, more = {}) => ({label, kind: 'choice', required: true, value: 'No', state, why: 'proposed: a guess', ...(category && {category}), ...more});
  await runFill(body => w.call(w.started[0], body), {review: look([row('Criminal record?', 'proposed', 'knockout'), row('Public official?', 'saved', 'knockout'), row('I certify this', 'guess', 'legal'),
    row('Disability', 'check', 'demographic'), row('Accommodation?', 'page'), row('CV', 'document', '', {kind: 'file', value: 'cv.pdf'}), row('Start date', 'proposed', 'normal')])});
  const shown = await fill(w, 'GET');
  assert.deepEqual(shown.fields.map(each => [each.state, each.value, each.why]), [...Array(5).fill(['yours', '', '']), ['document', 'cv.pdf', 'proposed: a guess'], ['proposed', 'No', 'proposed: a guess']]);
  assert.ok(shown.fields.every(each => !('category' in each)), 'the kind of question is not kept or told');
});

const forms = async w => (await w.names()).filter(name => name.startsWith('server fill/')).length;
async function kept() {
  const w = await waiting();
  await w.answer([{label: 'Notice period', value: 'One month'}]);   // the typed answers too
  await runFill(body => w.call(w.started[1], body), {review: look(OPEN)});
  assert.equal(await forms(w), 3);
  return w;
}

test('the kept form, its picture and the typed answers go when the job is removed, and stay while another record names it', async () => {
  const w = await kept();
  const drop = async (table, id) => {
    const rows = (await w.push([])).changes, held = rows.find(each => each.table === table && each.id === id && !each.deleted);
    assert.equal((await w.push([{opId: `op-drop-${table}`, table, id, urlKey: 'jobs.example/1', base: held.rev, delete: true, set: {url: 'https://jobs.example/1'}}])).results[0].status, 'ok');
  };
  await w.application({stage: 'Saved'});
  await drop('matches', w.id);
  assert.equal(await forms(w), 3, 'the application still names the job');
  await drop('applications', (await w.push([])).changes.find(each => each.table === 'applications' && !each.deleted).id);
  assert.equal(await forms(w), 0);
});

test('they go when the yes to preparing is taken back, also on a moved account, and nothing else does', async () => {
  const w = await kept();
  const before = w.env.STORE_FILES.held.size;
  [...w.stores.values()][0].sql.exec("INSERT OR REPLACE INTO meta (name, value) VALUES ('move', ?)", JSON.stringify({state: 'moved'}));
  assert.equal((await w.takeBack()).ok, true);
  assert.equal(w.env.STORE_FILES.held.size, before - 3);
});

test('they go when the account is moved back to a computer', async () => {
  const w = await kept();
  const [storage] = w.stores.values(), before = w.env.STORE_FILES.held.size;
  storage.sql.exec("INSERT OR REPLACE INTO meta (name, value) VALUES ('move', ?)", JSON.stringify({state: 'moved'}));
  const move = async given => (await w.env.ACCOUNT_STORE.jurisdiction('eu').get('acc_a').fetch('https://store/sync', {method: 'POST',
    body: JSON.stringify({account: 'acc_a', writer: {device: 'device-1', kind: 'mac'}, versions: words, move: given})})).json();
  assert.equal((await move({do: 'begin', moveId: 'move-back-1', to: 'mac'})).state, 'moving');
  assert.equal(w.env.STORE_FILES.held.size, before, 'kept until the computer has everything');
  const zero = Object.fromEntries(COUNTED.map(table => [table, 0]));
  const {have} = await move({do: 'commit', moveId: 'move-back-1', counts: zero});
  storage.sql.exec("INSERT INTO runs (run, job, name, kind, ends) VALUES ('late', 'j', 'n', 'fill', '2999-01-01')");
  assert.equal((await move({do: 'commit', moveId: 'move-back-1', counts: have})).state, 'mac');
  assert.equal(w.env.STORE_FILES.held.size, before - 3);
  assert.deepEqual(storage.sql.exec('SELECT run FROM runs').toArray(), [], 'no run that was going on can write a form back');
});

test('they go with all the account\'s data', async () => {
  const w = await kept();
  assert.equal((await w.consentCall({kind: 'store'})).ok, true);
  assert.equal(w.env.STORE_FILES.held.size, 0);
});

test('a private answer typed on the phone reaches that one fill and is in no reply and no kept file', async () => {
  const w = await ready();
  await fill(w);
  const rows = [{label: 'Criminal record?', kind: 'text', required: true, value: '', state: 'empty', category: 'knockout'}, {label: 'Password', kind: 'text', required: true, value: '', state: 'yours', secret: true}];
  await runFill(body => w.call(w.started[0], body), {review: look(rows)});
  assert.deepEqual((await fill(w, 'GET')).fields.map(each => [each.state, each.filled, each.answerable]), [['yours', false, true], ['yours', false, false]]);
  assert.equal((await w.answer([{label: 'Password', value: 'x'}])).status, 409);
  const replies = [await w.answer([{label: 'Criminal record?', value: 'SECRET-ANSWER'}])];
  assert.equal(replies[0].state, 'started');
  const run = body => w.call(w.started[1], body);
  const read = await run({action: 'read'});
  assert.deepEqual(read.batch.jobs[0].private, [{label: 'Criminal record?', value: 'SECRET-ANSWER'}]);
  assert.ok(!read.batch.facts.standard.includes('SECRET-ANSWER'), 'never a standard answer, which the AI reads');
  assert.equal((await run({action: 'read'})).batch.jobs[0].private, undefined, 'read once, then gone');
  await runFill(run, {review: look([{...rows[0], value: 'SECRET-ANSWER', state: 'page'}, rows[1]])});
  replies.push(await fill(w, 'GET'));
  assert.deepEqual([replies[1].fields[0].filled, replies[1].fields[0].value], [true, '']);
  assert.ok(!JSON.stringify(replies).includes('SECRET-ANSWER'));
  assert.deepEqual((await w.names()).filter(name => name.includes('once')), []);
});

test('a private answer no run read is deleted at the next look', async () => {
  const w = await ready();
  await fill(w);
  await runFill(body => w.call(w.started[0], body), {review: look([{label: 'Disability', kind: 'text', required: false, value: '', state: 'empty'}])});
  await w.answer([{label: 'Disability', value: 'SECRET-ANSWER'}]);
  [...w.stores.values()][0].sql.exec('DELETE FROM runs');   // the run died before reading
  await fill(w, 'GET');
  assert.deepEqual((await w.names()).filter(name => name.includes('once')), []);
});

test('a private answer whose own run could not use it is deleted, and no other run types it', async () => {
  const w = await ready();
  await fill(w);
  await runFill(body => w.call(w.started[0], body), {review: look([{label: 'Disability', kind: 'text', required: false, value: '', state: 'empty'}])});
  await w.answer([{label: 'Disability', value: 'SECRET-ANSWER'}]);
  const [storage] = w.stores.values();
  storage.sql.exec("UPDATE runs SET run = 'another-run'");
  const other = await w.call(w.started[1].replace(/~[^~]+~/, '~another-run~'), {action: 'read'});
  assert.ok(!JSON.stringify(other).includes('SECRET-ANSWER'));
  storage.sql.exec('DELETE FROM runs');
  await w.answer([{label: 'Disability', value: 'SECRET-ANSWER'}]);
  storage.sql.exec("UPDATE runs SET stamp = 'facts changed since'");
  assert.equal((await w.call(w.started[2], {action: 'read'})).error, 'changed');
  assert.deepEqual((await w.names()).filter(name => name.includes('once')), []);
});

test('a run is told a site our container accepts', async () => {
  const w = await ready();
  await fill(w);
  assert.equal(w.sites[0], 'https://www.jobadabra.top');   // ops/hosted/prepare/main.mjs OWN_SITE
});

test('with the stored CV replaced or gone, documents made from the old one no longer count', async () => {
  const {keepFile, removeFile} = await load('shared/store/account-files.js');
  const {AccountStore} = await load('shared/store/account-store.js'), {codecOf} = await load('shared/store/keys.js');
  for (const change of ['replaced', 'removed']) {
    const w = await ready(), codec = await codecOf(w.env, 'acc_a'), store = new AccountStore(w.stores.get('acc_a'), codec);
    assert.equal((await w.documents()).state, 'ready');
    const held = (await store.list('files')).find(each => each.data.name === 'cv.pdf');
    if (change === 'removed') await removeFile(w.env, 'acc_a', store, held.id, {writer: 'mac'});
    else await keepFile(w.env, 'acc_a', codec, store, {name: 'cv.pdf', bytes: new TextEncoder().encode('%PDF another CV')}, {writer: 'mac'});
    assert.equal((await w.documents()).state, 'none', change);
  }
});
