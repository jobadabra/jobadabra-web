// The "prepare this job" route (api/prepare-job.js) with the real store behind it. Guard: money — without it a job is paid for twice, or a stranger starts paid runs.
// Built on the same world as store-prepare.test.js, our runner's way into one account's copy (api/store-prepare.js, shared/store/prepare-run.js) with the real object behind it. Guard: privacy — without it the CV and facts could be read without the person's
// own yes, for another job or account, after the run, or something of the person's could be written over.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import {consent} from '../../../api/store-consent.js';
import {phoneStore} from '../../../api/store-phone.js';
import {prepareRun} from '../../../shared/store/prepare-run.js';
import {HASH, load, AI, CODE, MADE, ONE, pressed, words} from './store-world.js';

const {runPrepare} = await load('hosted/prepare/run.mjs');
const {inputsFor} = await load('hosted/prepare/sample.mjs');
const {DAY_JOBS} = await load('shared/store/prepare-run.js');
const {BATCH} = await load('shared/store/job-source.js');
const {AccountStore} = await load('shared/store/account-store.js');

test('off unless the switch and a runner are there; a stranger reaches nothing; a job is named by its code', async () => {
  const w = await pressed();
  for (const without of ['PREPARE_JOBS', 'PREPARE_RUNNER', 'STORE']) {
    const kept = w.env[without];
    delete w.env[without];
    assert.deepEqual(await w.route('POST'), [404, 'off'], without);
    w.env[without] = kept;
  }
  assert.equal((await w.route('POST', CODE, {}))[0], 401);
  assert.equal((await w.route('POST', CODE, {authorization: 'Bearer JPH1.nobody.nothing'}))[0], 410);
  assert.deepEqual(await w.route('POST', '00000000'), [404, 'no such job']);
  assert.deepEqual(await w.route('POST', 'x'), [400, 'bad body']);
  assert.equal(w.started.length, 0);
});

test('an iPhone a computer gave the lists to starts a run; without that view, or once it is taken back, it does not', async () => {
  const w = await pressed();
  const phone = 'p'.repeat(22), key = 's'.repeat(43), bearer = {authorization: `Bearer JPH1.${phone}.${key}`};
  w.env.PHONE_COPY = 'on';
  w.env.STATS.db.prepare("INSERT INTO phones (id, install, secret, model, pledge, asked_at, ends_at, seen_at, allowed_at) VALUES (?, ?, ?, 'iPhone', 'x', 'x', 'x', '2999', 'x')").run(phone, ONE, createHash('sha256').update(key).digest('hex'));
  assert.deepEqual(await w.route('POST', CODE, bearer), [403, 'not allowed']);
  const give = async allow => (await phoneStore(new Request('https://x/api/app/phone/store', {method: 'PUT', headers: await w.headers(), body: JSON.stringify({id: phone, allow})}), w.env, new Date(), words)).status;   // clock: relative to this run, whose records are made now
  assert.equal(await give(true), 200);
  assert.deepEqual(await w.route('POST', CODE, bearer), [200, 'started']);
  assert.deepEqual(await w.route('GET', CODE, bearer), [200, 'running']);
  assert.equal(await give(false), 200);
  assert.deepEqual(await w.route('GET', CODE, bearer), [403, 'not allowed']);
});

test('pressed twice starts one run; ready is said and nothing starts again', async () => {
  const w = await pressed();
  assert.deepEqual(await w.route('GET'), [200, 'none']);
  assert.deepEqual(await w.route('POST'), [200, 'started']);
  assert.deepEqual([await w.route('POST'), await w.route('GET'), w.started.length], [[200, 'running'], [200, 'running'], 1]);
  await w.made(w.started[0]);
  assert.deepEqual([await w.route('GET'), await w.route('POST'), w.started.length], [[200, 'ready'], [200, 'ready'], 1]);
});

test('a run that dies half way is over after its time, and the next one does not draft the answers again', async () => {
  const w = await pressed();
  await w.route('POST');
  await w.answersDrafted(w.started[0]);
  assert.deepEqual(await w.route('GET'), [200, 'running']);
  const later = new Date(Date.now() + 16 * 60000);   // clock: relative to this run, whose records are made now
  const got = await prepareRun(w.env, w.stores.get('acc_a'), 'acc_a', {action: 'state', job: {code: CODE}}, words, later);
  assert.equal((await got.json()).state, 'none');
  await prepareRun(w.env, w.stores.get('acc_a'), 'acc_a', {action: 'start', run: 'next', job: {code: CODE}}, words, later);
  const read = await prepareRun(w.env, w.stores.get('acc_a'), 'acc_a', {action: 'read', run: 'next'}, words, later);
  assert.equal((await read.json()).kitDone, true);
});

test('a runner that cannot be reached leaves nothing running', async () => {
  const w = await pressed();
  w.env.PREPARE_RUNNER = {fetch: async () => { throw new Error('down'); }};
  assert.deepEqual(await w.route('POST'), [503, 'runner']);
  assert.deepEqual(await w.route('GET'), [200, 'none']);
});

test('the yes taken back while it runs: the run reaches nothing and a press is refused', async () => {
  const w = await pressed();
  await w.route('POST');
  await w.turnOff();
  assert.equal((await w.call(w.started[0], {action: 'read'})).status, 403);
  assert.deepEqual(await w.route('POST'), [403, 'no consent']);
});

test('a job under the bar or from LinkedIn starts nothing, and what the run could not write is said to the phone', async () => {
  const w = await pressed();
  const low = 'https://jobs.example/low', linked = 'https://www.linkedin.com/jobs/view/1';
  await w.push([low, linked].map((url, n) => ({opId: `op-low-${n}00`, table: 'matches', urlKey: url, base: 0, set: {url, title: 'Nurse', fit: n ? 90 : 69}})));
  const code = url => createHash('sha1').update(url).digest('hex').slice(0, 8);
  assert.deepEqual([await w.route('POST', code(low)), await w.route('POST', code(linked)), w.started.length], [[200, 'skipped'], [200, 'skipped'], 0]);
  await w.route('POST');
  const send = async body => w.call(w.started[0], body);
  assert.deepEqual(await runPrepare(send, {draft: async () => ({ok: false, error: 'no-posting'})}), {ok: false, error: 'no-posting'});
  assert.deepEqual([await w.route('GET'), await w.route('POST'), w.started.length], [[200, 'skipped'], [200, 'skipped'], 1]);
});

// An Always on find, as the run's result post leaves it in the inbox.
const FOUND = {url: 'https://jobs.example/new', title: 'Nurse', company: 'Fabrikam', location: 'Bern', fit: 85, description: 'Night shifts on the ward.'};
const foundBy = (w, more = {}) => w.env.STATS.db.prepare('INSERT INTO hosted_inbox (account, run, job, payload, at) VALUES (?, ?, ?, ?, ?)').run('acc_a', 'r1', FOUND.url, JSON.stringify({...FOUND, ...more}), '2027-01-01T10:00:00Z');
const NEW = createHash('sha1').update(FOUND.url).digest('hex').slice(0, 8), NAME = createHash('sha1').update(FOUND.url).digest('hex');
const collected = (w, more = {}) => w.push([{opId: `op-got-${Math.random().toString(36).slice(2, 10)}`, table: 'matches', urlKey: 'jobs.example/new', base: 0, set: {url: FOUND.url, title: 'Nurse', company: 'Fabrikam', fit: 85, status: 'Open', ...more}}]);

test('a job Always on found, which the computer has not collected, is prepared from its own text, under the same limits and proof', async () => {
  const w = await pressed();
  assert.deepEqual(await w.route('POST', NEW), [404, 'no such job']);
  foundBy(w);
  assert.equal((await w.route('POST', NEW, {}))[0], 401);
  assert.deepEqual(await w.route('POST', NEW), [200, 'started']);
  const read = await w.call(w.started[0], {action: 'read'});
  assert.deepEqual([read.job.company, read.job.description], ['Fabrikam', 'Night shifts on the ward.']);
  await w.made(w.started[0]);
  assert.ok((await w.names()).includes(`server prepared/${NAME}.json`), 'named by the job\'s link');
  const other = await pressed({prepareYes: false});
  foundBy(other);
  assert.deepEqual(await other.route('POST', NEW), [403, 'no consent']);
});

test('the computer collects it later: one job, not two, nothing made or paid for again', async () => {
  const w = await pressed();
  foundBy(w);
  await w.route('POST', NEW);
  await w.made(w.started[0]);
  await collected(w);
  await w.push([{opId: 'op-text-0001', table: 'sections', base: 0, set: {app_id: '', name: `posting:${FOUND.url}`, text: 'Night  shifts on the ward.\n'}}]);
  assert.deepEqual([await w.route('GET', NEW), await w.route('POST', NEW), w.started.length], [[200, 'ready'], [200, 'ready'], 1]);
  assert.equal((await w.names()).filter(name => name.includes('prepared/')).length, 2, 'one job\'s two records');
});

test('the computer found and took it on itself meanwhile: the run asks no more and keeps nothing, and a press starts none', async () => {
  const w = await pressed();
  foundBy(w);
  await w.route('POST', NEW);
  await w.call(w.started[0], {action: 'read'});
  await collected(w);
  assert.deepEqual(await w.route('GET', NEW), [200, 'running'], 'the same job, still one run');
  await w.push([{opId: 'op-took-0001', table: 'applications', id: 'app-9', urlKey: 'jobs.example/new', base: 0, set: {url: FOUND.url, title: 'Nurse', stage: 'Kit ready'}}]);
  assert.equal((await w.call(w.started[0], AI)).error, 'on-computer');
  assert.deepEqual([await w.route('POST', NEW), w.started.length], [[200, 'on-computer'], 1]);
  assert.deepEqual(await w.names(), ['mac cv.pdf']);
});

test('a Word CV waits for the computer: no run starts and nothing is paid for', async () => {
  const w = await pressed();
  const pushed = await w.push([{opId: 'op-word-0001', table: 'settings', id: 'prepare_inputs', base: 1, set: {...inputsFor(HASH), wordCv: true}}]);
  assert.equal(pushed.results[0].status, 'ok', JSON.stringify(pushed.results));
  assert.deepEqual([await w.route('POST'), await w.route('GET'), w.started.length], [[200, 'waits'], [200, 'waits'], 0]);
});

test('the day\'s limit is said as such', async () => {
  const w = await pressed();
  const urls = Array.from({length: DAY_JOBS}, (_, n) => `https://jobs.example/more${n}`);
  await w.push(urls.map((url, n) => ({opId: `op-more-${n}00`, table: 'matches', urlKey: url, base: 0, set: {url, title: 'Nurse', fit: 80}})));
  const answers = [];
  for (const url of urls) answers.push((await w.route('POST', createHash('sha1').update(url).digest('hex').slice(0, 8)))[1]);
  answers.push((await w.route('POST'))[1]);
  assert.deepEqual(answers, [...Array(DAY_JOBS).fill('started'), 'daily limit']);
});

test('the computer comes back and takes the job on itself: no run starts, and a running one asks no more and keeps nothing', async () => {
  const w = await pressed();
  await w.route('POST');
  await w.call(w.started[0], {action: 'read'});
  const pushed = await w.application({stage: 'Kit ready'});
  assert.deepEqual(pushed.results.map(each => [each.status, each.why]), [['ok', undefined]]);
  assert.equal((await w.call(w.started[0], AI)).error, 'on-computer');
  assert.equal((await w.call(w.started[0], MADE)).error, 'on-computer');
  assert.deepEqual([await w.route('GET'), await w.route('POST'), w.started.length], [[200, 'on-computer'], [200, 'on-computer'], 1]);
  assert.deepEqual(await w.names(), ['mac cv.pdf']);
  const sent = await pressed();
  await sent.application({stage: 'Applied', applied_on: '2027-01-01'});
  assert.deepEqual(await sent.route('POST'), [200, 'applied']);
});

test('the same job under a link with tracking, another host case or a last slash is still left alone', async () => {
  const w = await pressed();
  await w.application({stage: 'Applied', applied_on: '2027-01-01', url: 'https://JOBS.example/1/?utm_source=mail'});
  assert.deepEqual(await w.route('POST'), [200, 'applied']);
});

// A Background or Full automation Apply leaves the record's stage as it was while it waits; only the computer's Applying list says it has the job.
test('a job in the computer\'s Applying list is the computer\'s, whatever its record says', async () => {
  const w = await pressed();
  const pushed = await w.push([{opId: 'op-list-0001', table: 'lists', id: 'applying:queued-1', base: 0, set: {urlKey: 'https://jobs.example/1', step: 'filling', section: 'now', order: 0}}]);
  assert.deepEqual(pushed.results.map(each => [each.status, each.why]), [['ok', undefined]]);
  assert.deepEqual([await w.route('POST'), w.started.length], [[200, 'on-computer'], 0]);
});

// `applying_here` (ISO time): the computer's own mark, written when Apply is pressed and cleared when it ends unsent. It does not run out: a lost computer may have sent.
test('a record the computer marked as applying is the computer\'s, however old the mark, until the computer clears it', async () => {
  const w = await pressed();
  const pushed = await w.application({stage: 'Saved', applying_here: '2025-01-01T10:00:00Z'});
  assert.deepEqual(pushed.results.map(each => each.status), ['ok']);
  assert.deepEqual([await w.route('POST'), w.started.length], [[200, 'on-computer'], 0]);
  await w.push([{opId: 'op-cleared-01', table: 'applications', id: 'app-1', urlKey: 'jobs.example/1', base: pushed.results[0].rev, set: {applying_here: ''}}]);
  assert.deepEqual(await w.route('POST'), [200, 'started']);
});

test('a job past the first batch is found by its code: the records are read a few at a time', async t => {
  const w = await pressed();
  const urls = Array.from({length: BATCH + 5}, (_, n) => `https://jobs.example/many${n}`);
  await w.push(urls.map((url, n) => ({opId: `op-many-${n}00`, table: 'matches', urlKey: url, base: 0, set: {url, title: 'Nurse', fit: 80}})));
  const whole = t.mock.method(AccountStore.prototype, 'list');   // every record of a table at once: what ran the object out of memory
  assert.equal((await w.route('POST', createHash('sha1').update(urls.at(-1)).digest('hex').slice(0, 8)))[1], 'started');
  assert.deepEqual(whole.mock.calls.map(call => call.arguments[0]).filter(table => ['matches', 'applications', 'lists'].includes(table)), []);
});
