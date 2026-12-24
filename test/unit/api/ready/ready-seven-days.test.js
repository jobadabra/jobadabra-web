// Guard: privacy — without it our servers could keep a person's unsent form longer than a day without their yes, keep more of it than the question names (a CV, a letter, a key), or keep it after they took the yes back.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ready, readyToken, sweep} from '../../../../api/ready.js';
import {withdrawAccount} from '../../../../api/ready-consent.js';
import {endHolds} from '../../../../api/ready-hold.js';
import {ME, OTHER, SITE, begun, keyOf, later, now} from './held-trial.js';

const DAY = 24 * 60, PAGE = {url: 'https://practice.example/form', storage: {cookies: [{name: 'step', value: '2'}], origins: []}, sessionStorage: {draft: '1'}, snapshot: {fields: [{id: 'why', value: 'my own words'}], files: [{name: 'cv.pdf', size: 3}]}};
const ask = async (w, method, path, body, {at = now, headers, install = ME} = {}) => {
  const got = await ready(new Request(`${SITE}/api/ready/${path}`, {method, headers: {...(headers || await keyOf(install)), 'content-type': 'application/json'}, body: body && JSON.stringify(body)}), w.e, at);
  return {status: got.status, ...(await got.json())};
};
const answer = (w, copy, given = {}) => ask(w, 'PUT', 'consent', {copy, copyVersion: 1, ...given});
const batch = w => w.e.STATS.db.prepare('SELECT id FROM ready_batches').get().id;
const save = async (w, page, at) => ask(w, 'PUT', 'handoff?job=j1', page, {at, headers: {authorization: `Bearer ${await readyToken(w.e, batch(w))}`}});
const files = w => [...w.e.HOSTED_STATE.m.keys()].filter(key => key.startsWith(`ready/${ME}/`)).map(key => key.split('/')[2].replace(/^.*\.json$/, 'sent')).sort();
const form = (w, at) => ask(w, 'GET', 'form?job=j1', undefined, {at});
const minutes = async (w, ...list) => { for (const each of list) { await endHolds(w.e, later(each), true); await sweep(w.e, later(each)); } };
/** A held form with its page saved, while the switch is on; `yes`: what the person answered. */
async function held(yes = 'yes', extra = {}) {
  const w = await begun(ME, {READY_HELD_COPY: 'on', ...extra});
  if (yes) assert.equal((await answer(w, yes)).status, 200);
  assert.equal((await save(w, {...PAGE, night: {answers: ['the AI said']}}, later(5))).status, 200, 'the form\'s own server may save its page while it is open');
  return w;
}

test('with the yes: the last page stays 7 more days, only what the question names, and goes to the minute', async () => {
  const w = await held(), changed = {...PAGE, snapshot: {...PAGE.snapshot, fields: [{id: 'why', value: 'changed on the phone'}]}};
  await minutes(w, DAY + 2);
  assert.equal((await save(w, changed, later(DAY + 4))).status, 200);
  await minutes(w, DAY + 5, DAY + 60);
  assert.deepEqual([files(w), w.held()], [['copy'], 0], 'no CV, letter, video or first page is left');
  assert.equal((await save(w, PAGE, later(DAY + 60))).status, 401, 'a closed form saves nothing more');
  const {form: told} = await form(w, later(DAY + 61)), end = Date.parse(told.copyUntil);
  assert.deepEqual([told.held, told.ended, Math.round((end - now) / 3600_000 / 24)], [false, 'hold_over', 8]);
  const page = await ask(w, 'GET', 'handoff?job=j1', undefined, {at: later(3 * DAY)});
  assert.equal(page.snapshot.fields[0].value, 'changed on the phone');
  assert.equal(page.night, undefined);
  const minute = Math.floor((end - now) / 60_000);
  await minutes(w, 5 * DAY, minute - 5);
  assert.equal((await form(w, later(minute - 5))).form.copyUntil, told.copyUntil, 'the end never moves');
  await minutes(w, minute + 5);
  assert.deepEqual([files(w), (await form(w, later(minute + 5))).form.copyUntil], [[], null]);
});

test('no answer, a no, the switch off, or a yes to other words: a day, as before', async () => {
  const cases = {'no answer': await held(''), no: await held('no'), off: await held(), older: await held(), 'our servers themselves: older words': await held()};
  cases.off.e.READY_HELD_COPY = 'off';
  cases.older.e.STATS.db.exec('UPDATE ready_copy_consents SET version = 0');
  cases['our servers themselves: older words'].e.STATS.db.exec('UPDATE ready_consents SET version = 0');
  for (const [name, w] of Object.entries(cases)) {
    await minutes(w, DAY + 2, DAY + 60);
    assert.deepEqual([files(w), (await form(w, later(DAY + 61))).form.copyUntil], [[], null], name);
  }
});

test('a sent form gets no copy; a press nobody accounted for keeps it until the person says', async () => {
  const sent = await held(), row = "INSERT INTO ready_attempts (install, session, job, attempt, batch, at, state, ended) VALUES (?, 'held', 'j1', 'a', ?, 'x', ?, ?)";
  sent.e.STATS.db.prepare(row).run(ME, batch(sent), 'submitted', 'confirmed');
  await minutes(sent, DAY + 2, DAY + 60);
  assert.deepEqual(files(sent), []);
  const unsure = await held();
  unsure.e.STATS.db.prepare(row).run(ME, batch(unsure), null, null);
  await minutes(unsure, DAY + 2, DAY + 60);
  assert.deepEqual(files(unsure), ['copy']);
});

test('each way out deletes the copy at once: the computer has it, sent, cancelled, a no, the whole yes taken back, Delete everything, Always on turned off', async () => {
  const ways = {
    ...Object.fromEntries(['kept', 'sent', 'cancelled'].map(done => [done, (w, at) => ask(w, 'POST', 'form', {job: 'j1', done}, {at})])),
    'a no, from an app with older words, the switch off': w => { w.e.READY_HELD_COPY = 'off'; return answer(w, 'no', {copyVersion: 0}); },
    withdrawn: w => ask(w, 'DELETE', 'consent'),
    everything: w => ask(w, 'DELETE', 'data'),
    'Always on turned off (api/hosted-state.js)': async w => ({status: await withdrawAccount(w.e, 'account-1', ME, later(DAY + 70)) ? 200 : 0}),
  };
  for (const [name, way] of Object.entries(ways)) {
    const w = await held();
    await minutes(w, DAY + 2, DAY + 60);
    assert.deepEqual(files(w), ['copy'], name);
    assert.equal((await way(w, later(DAY + 70))).status, 200, name);
    assert.deepEqual([files(w), (await form(w, later(DAY + 71))).form.copyUntil], [[], null], name);
  }
});

test('the question: offered only where forms are held and the switch is on; its answer comes alone or with the first yes; other words are refused', async () => {
  const w = await begun(ME, {READY_HELD_COPY: 'on'}), copy = async install => (await ask(w, 'GET', 'consent', undefined, {install})).copy;
  assert.deepEqual([await copy(ME), await copy(OTHER)], [{open: true, version: 1, answer: ''}, {open: false, version: 1, answer: ''}]);
  assert.equal((await ask(w, 'PUT', 'consent', {version: 1, copy: 'yes', copyVersion: 1})).status, 200);
  assert.equal((await copy(ME)).answer, 'yes');
  assert.deepEqual([(await answer(w, 'yes', {copyVersion: 2})).status, (await answer(w, 'maybe')).status, (await ask(w, 'PUT', 'consent', {copy: 'yes', copyVersion: 1}, {install: OTHER})).status], [409, 400, 404]);
  w.e.READY_HELD_COPY = 'off';
  assert.equal((await copy(ME)).open, false);
  await ask(w, 'DELETE', 'consent');
  assert.equal((await ask(w, 'PUT', 'consent', {version: 1, copy: 'yes', copyVersion: 1})).status, 404);
  assert.equal((await ask(w, 'GET', 'consent')).agreed, false, 'refused as a whole: the app and the site say the same');
});

test('a form whose server stopped early: its page is told and served until its day is over, with no yes needed', async () => {
  const w = await held('');
  w.form = {ended: 'lost', began: 0, endedAt: 60_000};
  await endHolds(w.e, later(30), true);
  const {form: told} = await form(w, later(40));
  assert.deepEqual([told.ended, told.copyUntil], ['server_stopped', later(DAY).toISOString()]);
});

test('cancelled, or a no, in the moment a page is being written: nothing of it stays', async () => {
  const during = (w, kind, act) => { const store = w.e.HOSTED_STATE, put = store.put.bind(store); store.put = async (key, ...rest) => { if (key.includes(`/${kind}/`)) { store.put = put; await act(); } return put(key, ...rest); }; };
  const cancel = (w, at) => ask(w, 'POST', 'form', {job: 'j1', done: 'cancelled'}, {at});
  for (const act of [w => cancel(w, later(DAY + 60)), w => answer(w, 'no')]) {
    const w = await held(); let ran = 0;
    during(w, 'copy', async () => { ran = (await act(w)).status; });
    await minutes(w, DAY + 60, DAY + 65);
    assert.deepEqual([ran, files(w)], [200, []]);
  }
  const w = await held(); let ran = 0;
  during(w, 'handoff', async () => { ran = (await cancel(w, later(10))).status; });
  assert.equal((await save(w, PAGE, later(10))).status, 404);
  assert.deepEqual([ran, files(w).filter(kind => kind !== 'sent')], [200, []]);
});

test('never the CV, the letter or the video, nor anything the question does not name; what is stored cannot be read without the key', async () => {
  const w = await held('yes'), store = w.e.HOSTED_STATE;
  await save(w, {...PAGE, cv: 'THE CV', letter: 'THE LETTER', video: 'THE VIDEO', night: {answers: ['the AI said']}}, later(6));
  await store.put(`ready/${ME}/video/${batch(w)}/j1.webm`, new Uint8Array([1, 2, 3]));
  assert.deepEqual(files(w), ['handoff', 'sent', 'video']);
  await minutes(w, DAY + 2, DAY + 60);
  assert.deepEqual(files(w), ['copy'], 'the CV and letters sent for the fill, and the video, went with the day');
  const {status, ok, ...page} = await ask(w, 'GET', 'handoff?job=j1', undefined, {at: later(DAY + 61)});
  assert.deepEqual([status, ok, page], [200, true, PAGE]);
  const raw = new TextDecoder().decode([...store.m.values()][0]);
  for (const word of ['my own words', 'practice.example', 'step']) assert.equal(raw.includes(word), false, word);
});

test('before the migration has run: the site works as today, nobody is asked', async () => {
  const w = await begun(ME, {READY_HELD_COPY: 'off'});
  w.e.STATS.db.exec('DROP TABLE ready_copies; DROP TABLE ready_copy_consents');
  assert.deepEqual((await ask(w, 'GET', 'consent')).copy, {open: false, version: 1, answer: ''});
  assert.equal((await form(w, later(10))).form.held, true);
  await save(w, PAGE, later(10));
  await minutes(w, DAY + 2, DAY + 60);
  assert.deepEqual([files(w), (await form(w, later(DAY + 61))).status], [[], 200]);
  assert.equal((await ask(w, 'DELETE', 'data')).status, 200);
});
