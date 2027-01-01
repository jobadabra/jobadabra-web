// The one Send record (shared/store/send-record.js): every order of events that once sent a job twice, played through it. Each test names who did what, in order.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {PRESS_MS, answerPress, askAgain, askToSend, pressEnded, pressedAnyway, pressesOf} from '../../../../shared/store/send-record.js';

const ME = 'acc_a', LINK = `link:${'a'.repeat(64)}`, OTHER = `link:${'b'.repeat(64)}`, FORM = `form:${'c'.repeat(64)}`, CODE = 'code:1a2b3c4d';
const T0 = Date.parse('2027-01-01T10:00:00Z'), after = ms => new Date(T0 + ms), LATER = after(PRESS_MS);

function world() {
  const db = new DatabaseSync(':memory:'), folder = new URL('../../../../db/record-migrations/', import.meta.url);
  for (const file of readdirSync(folder).sort()) db.exec(readFileSync(new URL(file, folder), 'utf8'));
  const statement = (text, args = []) => ({bind: (...v) => statement(text, v), now: () => ({meta: {changes: Number(db.prepare(text).run(...args).changes)}}), async run() { return this.now(); },
    first: async () => db.prepare(text).get(...args) ?? null, all: async () => ({results: db.prepare(text).all(...args)})});
  const batch = async list => { db.exec('BEGIN'); try { const done = list.map(one => one.now()); db.exec('COMMIT'); return done; } catch (error) { db.exec('ROLLBACK'); throw error; } };
  const env = {db, SENT_KEY: 'k'.repeat(32), RECORDS: {prepare: text => statement(text), batch}};
  let n = 0;
  const device = name => {
    const say = (fn, more = {}) => (press, extra = {}, at = after(0)) => fn(env, ME, {press, names: [LINK], device: name, ...more, ...extra}, at);
    return {id: () => `${name}-press-${++n}`, person: say(askToSend, {by: 'person'}), auto: say(askToSend, {by: 'automatic'}), ended: say(pressEnded), browser: say(pressedAnyway)};
  };
  return {env, mac: device('mac'), mac2: device('mac2'), phone: device('phone'), server: device('server'), answer: (press, sent, at = LATER) => answerPress(env, ME, {press, sent}, at)};
}
const why = answer => (answer.ok ? 'yes' : answer.why);

test('one press of a job goes out, whoever asks second, by whichever shared name', async () => {
  const {mac, mac2, phone, server} = world(), one = mac.id();
  assert.deepEqual(await mac.auto(one, {names: [LINK, CODE, FORM]}), {ok: true, until: LATER.toISOString()});
  assert.deepEqual(await mac2.person(mac2.id()), {ok: false, why: 'open', press: one, device: 'mac', at: after(0).toISOString()});
  assert.equal(why(await phone.person(phone.id(), {names: [CODE]})), 'open');
  assert.equal(why(await server.auto(server.id(), {names: [OTHER, FORM]})), 'open');
  assert.equal(why(await server.auto(server.id(), {names: [OTHER]})), 'yes');   // another job goes on
});

test('two asks in the same moment: one yes', async () => {
  const {mac, mac2, phone, server} = world();
  const answers = await Promise.all([mac.auto(mac.id()), mac2.person(mac2.id()), phone.person(phone.id()), server.auto(server.id())]);
  assert.deepEqual(answers.map(why).sort(), ['open', 'open', 'open', 'yes']);
});

test('a permission is for one press: asked again under the same id it is refused, also after its time', async () => {
  const {mac} = world(), one = mac.id();
  await mac.person(one);
  assert.equal(why(await mac.person(one)), 'used');
  assert.equal(why(await mac.person(one, {}, after(10 * PRESS_MS))), 'used');
});

test('the phone was permitted and sent nothing; another computer says "Yes, it was sent"; the phone may not press', async () => {
  const {phone, answer} = world(), one = phone.id();
  await phone.person(one);
  assert.deepEqual(await answer(one, true), {ok: true});
  assert.equal(why(await phone.person(one, {}, LATER)), 'used');
  await phone.ended(one, {how: 'nothing_pressed'}, LATER);   // its own late word takes their answer back for nobody
  assert.equal(why(await phone.person(phone.id(), {}, LATER)), 'sent');
});

test('the phone presses; one computer says "Yes", this one says "No": it stays sent', async () => {
  const {phone, mac2, answer} = world(), one = phone.id();
  await phone.person(one);
  await answer(one, true);
  assert.deepEqual(await answer(one, false), {ok: false, why: 'sent'});
  assert.equal(why(await mac2.person(mac2.id(), {}, LATER)), 'sent');
});

test('two open presses: a "No" about one frees nothing while the other is open', async () => {
  const {mac, mac2, server, answer} = world(), one = mac.id(), theirs = mac2.id();
  await mac.person(one);
  await mac2.browser(theirs);   // their own Chrome could not be held back
  assert.deepEqual(await answer(one, false), {ok: true});
  assert.deepEqual([why(await server.auto(server.id(), {}, LATER)), (await mac.person(mac.id(), {}, LATER)).press], ['open', theirs]);
  await answer(theirs, false);
  assert.equal(why(await mac.person(mac.id(), {}, LATER)), 'yes');
});

test('after a "No" only their own press may follow, also after one that pressed nothing', async () => {
  const {mac, server, answer} = world(), one = mac.id(), two = mac.id();
  await mac.auto(one);
  await answer(one, false);
  assert.equal(why(await server.auto(server.id(), {}, LATER)), 'not_sent');
  assert.equal(why(await mac.person(two, {}, LATER)), 'yes');
  await mac.ended(two, {how: 'nothing_pressed'}, LATER);
  assert.equal(why(await mac.auto(mac.id(), {}, LATER)), 'not_sent');
});

test('a "No" waits while the press may still be on its way; an old word said again after it changes nothing', async () => {
  const {mac, answer} = world(), one = mac.id();
  await mac.person(one);
  assert.deepEqual(await answer(one, false, after(PRESS_MS - 1)), {ok: false, why: 'young'});
  await mac.ended(one, {how: 'form_open'});
  assert.deepEqual(await answer(one, false, after(1)), {ok: true});   // its end was told: nothing is on its way
  await mac.ended(one, {how: 'form_open'});
  await mac.browser(one);
  assert.equal(why(await mac.person(mac.id(), {}, LATER)), 'yes');
});

test('no time clears a press nobody heard the end of', async () => {
  const {mac, server} = world();
  await mac.auto(mac.id());
  assert.equal(why(await server.auto(server.id(), {}, after(400 * 86_400_000))), 'open');
});

test('a lost answer: the press is told as not made, and the ask that lands after that word permits nothing and holds nothing', async () => {
  const {mac, mac2} = world(), lost = mac.id();
  await mac.ended(lost, {how: 'nothing_pressed'});
  assert.equal(why(await mac.person(lost)), 'used');
  assert.equal(why(await mac2.auto(mac2.id())), 'yes');
});

test('only the device that asked can say nothing was pressed', async () => {
  const {mac, mac2} = world(), one = mac.id();
  await mac.person(one);
  await mac2.ended(one, {how: 'nothing_pressed'});
  assert.equal(why(await mac2.person(mac2.id())), 'open');
});

// Server applying's orders, 1 Jan 2027: (k), (j), (l), (m), (i), (o) and copied app data.
test('an older "No" never touches a newer press', async () => {
  const {mac, server, answer} = world(), one = mac.id(), two = mac.id();
  await mac.person(one);
  await answer(one, false);
  await mac.person(two, {}, LATER);
  await answer(one, false, after(5 * PRESS_MS));
  assert.equal((await server.auto(server.id(), {}, after(5 * PRESS_MS))).press, two);
});

test('"No", then "I submitted it": sent, and a later "No" does not undo it', async () => {
  const {mac, answer} = world(), one = mac.id();
  await mac.person(one);
  for (const [said, is] of [[false, 'not_sent'], [true, 'sent'], [false, 'sent']]) { await answer(one, said); assert.equal(why(await mac.auto(mac.id(), {}, LATER)), is); }
});

test('the page took nothing, or the press was refused before it was made: another sender may go, and the first may fill again', async () => {
  const {mac, phone, server} = world(), one = mac.id(), two = phone.id();
  await mac.person(one);
  await mac.ended(one, {how: 'nothing_pressed'});
  assert.equal(why(await phone.person(two)), 'yes');
  await phone.ended(two, {how: 'nothing_pressed'});
  assert.equal(why(await phone.person(phone.id())), 'yes');
  assert.equal(why(await server.auto(server.id())), 'open');
});

test('a night meets a job a computer proved sent: told "sent", never "not sent", and its own ask leaves no line', async () => {
  const {env, mac, server} = world(), one = mac.id();
  await mac.auto(one);
  await mac.ended(one, {how: 'sent'});
  assert.deepEqual(await server.auto(server.id()), {ok: false, why: 'sent', press: one, device: 'mac', at: after(0).toISOString()});
  assert.equal((await pressesOf(env, ME, [LINK])).length, 1);
});

test('a second computer made from copied app data uses the first one\'s press id: refused, and its "nothing pressed" frees nothing', async () => {
  const {mac, mac2} = world(), one = mac.id();
  await mac.person(one);
  assert.equal(why(await mac2.person(one)), 'used');
  await mac2.ended(one, {how: 'nothing_pressed'});
  assert.equal(why(await mac2.person(mac2.id())), 'open');
});

test('a refused call ties no job to a press: an ask under a used id, and a word the press does not take', async () => {
  const {mac, mac2, server} = world(), one = mac.id(), other = {names: [OTHER]};
  await mac.person(one);
  assert.equal(why(await mac.person(one, other)), 'used');   // the same id, device and time
  await mac2.ended(one, {how: 'nothing_pressed', ...other});
  await mac2.ended(one, {how: 'form_open', ...other});
  await mac.ended(one, {how: 'sent'});
  await mac.ended(one, {how: 'nothing_pressed', ...other});
  await mac.ended(one, {how: 'no_word', ...other});
  assert.equal(why(await server.auto(server.id(), other)), 'yes');
});

test('a proof said again with the form\'s address, known only now, blocks by that address too', async () => {
  const {mac, mac2, server} = world(), one = mac.id();
  await mac.person(one);
  await mac.ended(one, {how: 'sent'});
  await mac2.ended(one, {how: 'sent', names: [LINK, FORM]});
  assert.equal(why(await server.auto(server.id(), {names: [FORM]})), 'sent');
});

test('a proof wins over a "No"; a second proven press is told as twice', async () => {
  const {mac, mac2, answer} = world(), one = mac.id(), two = mac2.id();
  await mac.person(one);
  await answer(one, false);
  await mac2.person(two, {}, LATER);
  assert.deepEqual(await mac2.ended(two, {how: 'sent'}), {twice: false});
  assert.deepEqual(await mac.ended(one, {how: 'sent'}), {twice: true});
  assert.equal(why(await mac.person(mac.id(), {}, LATER)), 'sent');
});

test('a proof of a press the record never heard of closes the job', async () => {
  const {mac, server} = world();
  await mac.ended(mac.id(), {how: 'sent'});
  assert.equal(why(await server.auto(server.id())), 'sent');
});

test('the record cannot be read, has no key or another key: nobody may send, and nothing is called written', async () => {
  const {env, mac} = world(), ask = other => askToSend({...env, ...other}, ME, {press: mac.id(), names: [LINK], device: 'mac', by: 'person'});
  await mac.ended(mac.id(), {how: 'sent', names: [OTHER]});
  for (const other of [{RECORDS: undefined}, {SENT_KEY: undefined}, {SENT_KEY: 'x'.repeat(32)}, {RECORDS: {...env.RECORDS, batch: async () => { throw new Error('down'); }}}]) assert.equal(why(await ask(other)), 'later');
  await assert.rejects(() => pressEnded({...env, SENT_KEY: 'x'.repeat(32)}, ME, {press: mac.id(), names: [LINK], device: 'mac', how: 'sent'}), /SENT_KEY/);
  assert.equal(why(await ask({})), 'yes');   // none of those left a line behind
});

test('another account is not held back, and its presses cannot be answered', async () => {
  const {env, mac} = world(), one = mac.id();
  await mac.person(one);
  assert.equal(why(await askToSend(env, 'acc_b', {press: 'their-press-1', names: [LINK], device: 'x', by: 'automatic'}, after(0))), 'yes');
  assert.deepEqual(await answerPress(env, 'acc_b', {press: one, sent: false}, LATER), {ok: false, why: 'unknown'});
});

test('numbers only: no name is kept as it came, and a link is refused', async () => {
  const {env, mac} = world();
  await mac.person(mac.id(), {names: [LINK, CODE]});
  const kept = JSON.stringify([env.db.prepare('SELECT * FROM send_record').all(), env.db.prepare('SELECT * FROM send_names').all()]);
  for (const name of [LINK, CODE]) assert.ok(!kept.includes(name.split(':')[1]));
  for (const names of [['https://jobs.example/acme'], [], undefined, [LINK, 'acme'], Array(5).fill(LINK)]) await assert.rejects(() => mac.person(mac.id(), {names}), TypeError);
});

test('what the person is asked about: every press of the job, newest first', async () => {
  const {env, mac, mac2} = world(), one = mac.id(), two = mac2.id();
  await mac.person(one, {names: [LINK, CODE]});
  await mac2.browser(two, {names: [LINK, CODE]}, after(5));
  await mac.ended(one, {how: 'no_word', names: [LINK, CODE]});
  assert.deepEqual((await pressesOf(env, ME, [LINK, CODE])).map(row => [row.press, row.state, row.device, row.word]), [[two, 'open', 'mac2', 'browser'], [one, 'open', 'mac', 'no_word']]);
});

test('a link learnt only on the second ask is tied to the press: nobody else sends under it (#946)', async () => {
  const {env} = world(), ask = (press, names, device, fn = askAgain) => fn(env, ME, {press, names, device, by: 'automatic'}, after(0));
  assert.equal(why(await ask('press-one', [CODE], 'mac')), 'yes');
  assert.equal(why(await ask('press-one', [CODE, LINK], 'mac')), 'yes');
  assert.equal(why(await ask('press-two', ['code:other', LINK], 'mac2', askToSend)), 'open');
  // Another press already holds the name: the repeat is refused, and takes the name from nobody.
  assert.equal(why(await ask('press-three', [OTHER], 'phone')), 'yes');
  assert.equal(why(await ask('press-one', [CODE, OTHER], 'mac')), 'open');
});

test('a press heard of again after it was told as nothing takes the new time with it (#951)', async () => {
  const {env, answer} = world(), say = {press: 'press-one', names: [LINK], device: 'mac'};
  await askToSend(env, ME, {...say, by: 'person'}, after(0));
  await pressEnded(env, ME, {...say, how: 'nothing_pressed'}, after(0));
  await pressedAnyway(env, ME, {...say, until: after(3 * PRESS_MS).toISOString()}, after(0));
  assert.equal(why(await answer('press-one', false, after(2 * PRESS_MS))), 'young');
  // Said again with no time of its own: the held one stays.
  await pressEnded(env, ME, {...say, how: 'nothing_pressed'}, after(0));
  await pressedAnyway(env, ME, say, after(0));
  assert.equal(why(await answer('press-one', false, after(2 * PRESS_MS))), 'young');
});
