// Who the server store is for (shared/store/gate.js): the owner's account, and with STORE "list" the ids in STORE_ACCOUNTS; what a listed account holds stays protected whatever the switch.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {test} from 'node:test';
import {anyStoreHolder, holdsStore, mayUseStore, storeOpen} from '../../../shared/store/gate.js';

const env = (STORE, more = {}) => ({STORE, STORE_OWNER_ACCOUNT: 'acc_owner', STORE_ACCOUNTS: 'acc_two, acc_three', ...more});

test('a listed account is let in only with STORE "list", and stays protected whatever the switch', () => {
  const may = (store, account) => mayUseStore(env(store), account);
  assert.deepEqual(['off', 'owner', 'list'].map(store => [may(store, 'acc_owner'), may(store, 'acc_two'), may(store, 'acc_other')]), [[false, false, false], [true, false, false], [true, true, false]]);
  assert.deepEqual([holdsStore(env('off'), 'acc_two'), holdsStore(env('owner'), 'acc_other'), holdsStore(env('list'), undefined)], [true, false, false]);
  assert.deepEqual([storeOpen(env('list')), storeOpen(env('off')), anyStoreHolder({STORE_ACCOUNTS: ''})], [true, false, false]);
  assert.equal(mayUseStore({STORE: 'owner'}, undefined), false, 'no owner named: nobody, not an account without an id');
});

test('no route compares with the owner\'s id itself: each asks the gate', () => {
  const root = new URL('../../../', import.meta.url), allowed = ['shared/store/gate.js', 'api/ready-handover.js', 'api/device.js'];
  const files = ['api', 'shared'].flatMap(folder => readdirSync(new URL(`${folder}/`, root), {recursive: true}).filter(name => name.endsWith('.js')).map(name => `${folder}/${name}`));
  assert.deepEqual(files.filter(file => !allowed.includes(file) && /[!=]==? *env\.STORE_OWNER_ACCOUNT|env\.STORE_OWNER_ACCOUNT *[!=]==?|env\.STORE *[!=]==?/.test(readFileSync(new URL(file, root), 'utf8'))), []);
});
