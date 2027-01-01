// Guard: money — with the copy live for reading (a standing yes, STORE_SENDS "off") every Send asks what it asks without a copy: nothing is claimed, and no Send of ours waits for a link key.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {claimPress, closePress, copyAccount} from '../../../../api/ready-server-claim.js';
import {ME, now} from './held-trial.js';
import {A, C, MY_SECOND, URL_KEY, ledger, press, mac, withRealStore} from './handover-world.js';

// The account's store object is made at its first call, so `state()` fails while no Send has ever asked it.
const asked = store => { try { return store.state(); } catch { return 'never asked'; } };
const quiet = work => withRealStore((w, store) => { w.e.STORE_SENDS = 'off'; return work(w, store); });

test('two computers with the copy\'s link key: both permits as before the copy, and nothing is claimed', () => quiet(async (w, store) => {
  assert.equal((await press(w, ME, A)).status, 200);
  const other = await press(w, MY_SECOND, C);
  assert.equal(other.status, 200, JSON.stringify(other));
  assert.equal((await mac(w, {do: 'told', attempt: A, ended: 'confirmed', urlKey: URL_KEY})).status, 200);
  assert.deepEqual([ledger(w), asked(store)], [[], 'never asked']);
}));

test('our server\'s press is free, with a key, without one and with an unread batch', () => quiet(async (w, store) => {
  assert.equal(await copyAccount(w.e, ME), '');
  for (const urlKey of [URL_KEY, '', null]) {
    const claim = await claimPress(w.e, {install: ME, attempt: A, urlKey, person: false}, now);
    assert.deepEqual([claim.ok, claim.claimed], [true, false]);
  }
  await closePress(w.e, {install: ME, attempt: A, urlKey: URL_KEY}, 'submitted', now);
  assert.deepEqual([ledger(w), asked(store)], [[], 'never asked']);
}));

test('the computer is told the site keeps no watch on it, as before the copy', () => quiet(async w => {
  assert.equal((await mac(w, {do: 'here'})).status, 404);
}));
