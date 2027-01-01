// Guard: safety — without it our server could send an application the person already sent, or may have sent, from a computer the site did not hear enough from.
// The conditions to close before our server may send (spec docs/superpowers/specs/2026-12-23-one-owner-per-application-design.md, "Before our server may send"). Everyone here is made up.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ME, later, now} from './held-trial.js';
import {ACC, URL_KEY, MY_SECOND, A, B, world, mac, held, send, press, withRealStore, all} from './handover-world.js';

test('gap 1: "no word" with the job\'s link and no claim is claimed as the person\'s: neither our server nor their other computer sends it', () => withRealStore(async w => {
  assert.equal((await mac(w, {do: 'told', attempt: A, ended: 'no_word', urlKey: URL_KEY}, new Date())).status, 200);   // clock: relative the real store stamps with the real clock
  const other = await press(w, MY_SECOND, B, {}, new Date());   // clock: relative the real store stamps with the real clock
  assert.deepEqual([other.status, other.error], [409, 'already']);
}));

test('gap 1, our server: after "no word" with no claim its Send is refused', async () => {
  const w = world();
  await mac(w, {do: 'told', attempt: A, ended: 'no_word', urlKey: URL_KEY});
  const hold = await held(w);
  assert.equal((await send(w, hold, hold.at, B)).press, false);
});

test('gap 2: an automatic attempt after "nothing was pressed" is told so, not asked "was it sent?"', async () => {
  const w = world(), first = await press(w, ME, A);
  await mac(w, {do: 'told', attempt: A, ended: 'not_taken', claim: first.claim, urlKey: URL_KEY});
  const again = await press(w, ME, B);
  assert.deepEqual([again.status, again.error, again.sent?.ended], [409, 'already', 'not_taken']);
});

test('after the yes is taken back, how a claimed Send ended is still taken', () => withRealStore(async (w, store) => {
  const first = await press(w, ME, A, {}, new Date());   // clock: relative the real store stamps with the real clock
  w.e.STATS.db.prepare("UPDATE pro_accounts SET plan = 'free', status = 'canceled' WHERE id = ?").run(ACC);
  const {withdraw} = await import('../../../../shared/store/consent.js');
  await withdraw(w.e, ACC, 'store');
  const told = await mac(w, {do: 'told', attempt: A, ended: 'confirmed', claim: first.claim, urlKey: URL_KEY}, new Date());   // clock: relative the real store stamps with the real clock
  assert.equal(told.status, 200, JSON.stringify([told, all(w, store)]));
}));
