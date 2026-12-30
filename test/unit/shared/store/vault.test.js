// The vault (shared/store/vault.js): secrets sealed with their own key, never listed or synced, gone when the vault is started over or the store deleted.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {AccountStore} from '../../../../shared/store/account-store.js';
import {eraseStore} from '../../../../shared/store/erase.js';
import {codecFrom, createKey, loadKey} from '../../../../shared/store/keys.js';
import {connections, forgetSecret, keepSecret, secretFor, startOver} from '../../../../shared/store/vault.js';

function bucket() {
  const held = new Map();
  return {held, get: async n => (held.has(n) ? {arrayBuffer: async () => held.get(n).slice().buffer} : null),
    put: async (n, bytes, {onlyIf} = {}) => { if (onlyIf && held.has(n)) return null; held.set(n, new Uint8Array(bytes)); return {}; },
    head: async n => (held.has(n) ? {} : null), delete: async n => { held.delete(n); }, list: async () => ({objects: []})};
}
function storage() {
  const db = new DatabaseSync(':memory:');
  return {db, sql: {exec: (q, ...v) => { const s = db.prepare(q); const rows = s.columns().length ? s.all(...v) : (s.run(...v), []); return {toArray: () => rows.map(r => ({...r}))}; }},
    transactionSync: work => work(), deleteAll: async () => { for (const {name} of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) db.exec(`DROP TABLE ${name}`); }};
}
async function setup() {
  const env = {STORE_KEYS: bucket(), STORE_FILES: bucket(), STORE_KEK: 's'.repeat(32), VAULT_KEK: 'v'.repeat(32), STORE_SECRETS_SAVED: 'yes'};
  const kept = storage(), store = new AccountStore(kept, await codecFrom(await createKey(env, 'acc_a', 'data', env.STORE_KEK)));
  return {env, kept, store};
}
const token = {token: 'ntn_secret_value'};

test('a secret comes back only for server code, and nothing else shows it', async () => {
  const {env, kept, store} = await setup();
  await keepSecret(env, 'acc_a', store, 'notion', token);
  assert.deepEqual(await secretFor(env, 'acc_a', store, 'notion'), token);
  assert.equal(await secretFor(env, 'acc_a', store, 'gmail'), null);
  assert.ok(!Buffer.from(kept.db.prepare('SELECT data FROM vault').get().data).includes('ntn_secret_value'));
  const said = await connections(store);
  assert.deepEqual(said.map(c => Object.keys(c)), [['name', 'since']]);
  assert.deepEqual((await store.changes()).changes, []);
  await assert.rejects(() => store.list('vault'), /no table/);
  await assert.rejects(() => keepSecret(env, 'acc_a', store, 'password', {}), /no such secret/);
});

test('the data key and its wrapping secret do not open the vault', async () => {
  const {env, store} = await setup();
  await keepSecret(env, 'acc_a', store, 'ai', {key: 'sk-test'});
  const data = await codecFrom(await loadKey(env, 'acc_a', 'data', env.STORE_KEK));
  await assert.rejects(async () => data.open(await store.vaultSealed('ai'), 'acc_a|vault/ai'));
  await assert.rejects(() => secretFor({...env, VAULT_KEK: env.STORE_KEK}, 'acc_a', store, 'ai'));
  await assert.rejects(() => secretFor({...env, VAULT_KEK: undefined}, 'acc_a', store, 'ai'), /not set/);
});

test('a start-over that stopped half way leaves nothing listed once a secret is kept again', async () => {
  const {env, store} = await setup();
  await keepSecret(env, 'acc_a', store, 'gmail', {tenant: 't'});
  const drop = store.vaultDrop.bind(store);
  store.vaultDrop = async () => { throw new Error('database away'); };
  await assert.rejects(() => startOver(env, 'acc_a', store), /database away/);
  store.vaultDrop = drop;
  await keepSecret(env, 'acc_a', store, 'ai', {key: 'new'});
  assert.deepEqual((await connections(store)).map(c => c.name), ['ai']);
  assert.equal(await secretFor(env, 'acc_a', store, 'gmail'), null);
});

test('forgetting, starting over and deleting the store leave nothing that opens', async () => {
  const {env, store} = await setup();
  await keepSecret(env, 'acc_a', store, 'ai', {key: 'sk-test'});
  await keepSecret(env, 'acc_a', store, 'gmail', {tenant: 't'});
  await forgetSecret(store, 'gmail');
  assert.equal(await secretFor(env, 'acc_a', store, 'gmail'), null);
  const old = await store.vaultSealed('ai');
  await startOver(env, 'acc_a', store);
  assert.deepEqual(await connections(store), []);
  await keepSecret(env, 'acc_a', store, 'ai', {key: 'new'});
  await store.vaultPut('ai', old);   // an older copy put back does not open with the new key
  await assert.rejects(() => secretFor(env, 'acc_a', store, 'ai'));
  await eraseStore(env, 'acc_a', () => store.destroy());
  assert.equal(env.STORE_KEYS.held.size, 0);
});
