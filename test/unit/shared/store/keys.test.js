// One account's keys, files and deletion (shared/store/): after deletion no older copy of the database or of a file can be read.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {AccountStore} from '../../../../shared/store/account-store.js';
import {eraseStore} from '../../../../shared/store/erase.js';
import {getFile, putFile} from '../../../../shared/store/files.js';
import {codecFrom, createKey, destroyKeys, loadKey} from '../../../../shared/store/keys.js';

// R2 as this code uses it: get, put (with "only if none"), head, delete, list by prefix in pages of 2.
function bucket() {
  const held = new Map();
  return {held,
    get: async name => (held.has(name) ? {arrayBuffer: async () => held.get(name).slice().buffer} : null),
    put: async (name, bytes, {onlyIf} = {}) => { if (onlyIf?.get('If-None-Match') === '*' && held.has(name)) return null; held.set(name, new Uint8Array(bytes)); return {}; },
    head: async name => (held.has(name) ? {} : null),
    delete: async name => { held.delete(name); },
    list: async ({prefix}) => { const all = [...held.keys()].filter(k => k.startsWith(prefix)); return {objects: all.slice(0, 2).map(key => ({key})), truncated: all.length > 2}; }};
}
function storage(db = new DatabaseSync(':memory:')) {
  return {db,
    sql: {exec: (query, ...values) => { const statement = db.prepare(query); const rows = statement.columns().length ? statement.all(...values) : (statement.run(...values), []); return {toArray: () => rows.map(r => ({...r}))}; }},
    transactionSync: work => { db.exec('SAVEPOINT t'); try { const out = work(); db.exec('RELEASE t'); return out; } catch (error) { db.exec('ROLLBACK TO t; RELEASE t'); throw error; } },
    deleteAll: async () => { for (const {name} of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) db.exec(`DROP TABLE ${name}`); }};
}
const KEK = 'k'.repeat(32);
const env = () => ({STORE_KEYS: bucket(), STORE_FILES: bucket(), STORE_SECRETS_SAVED: 'yes'});
const text = value => new TextEncoder().encode(value);

test('a key is made once, comes back the same, and only the right secret, account and purpose open it', async () => {
  const e = env();
  assert.equal(await loadKey(e, 'acc_a', 'data', KEK), null);
  const [one, two] = await Promise.all([createKey(e, 'acc_a', 'data', KEK), createKey(e, 'acc_a', 'data', KEK)]);
  assert.deepEqual(one, two);
  assert.deepEqual(await loadKey(e, 'acc_a', 'data', KEK), one);
  assert.notDeepEqual(await createKey(e, 'acc_a', 'vault', KEK), one);
  assert.equal(e.STORE_KEYS.held.size, 2);
  await assert.rejects(() => loadKey(e, 'acc_a', 'data', 'x'.repeat(32)));
  await assert.rejects(() => createKey(e, 'acc_a', 'data', 'short'), /not set/);
  await assert.rejects(() => createKey(e, 'acc_a', 'other', KEK), /for what/);
  // One account's wrapped key put in another's place does not open.
  const [mine] = e.STORE_KEYS.held.keys();
  await createKey(e, 'acc_b', 'data', KEK);
  const theirs = [...e.STORE_KEYS.held.keys()].at(-1);
  e.STORE_KEYS.held.set(theirs, e.STORE_KEYS.held.get(mine));
  await assert.rejects(() => loadKey(e, 'acc_b', 'data', KEK));
  for (const bytes of e.STORE_KEYS.held.values()) assert.ok(!Buffer.from(bytes).includes(Buffer.from(one)), 'the key is not stored as it is');
});

test('a record and a file are sealed, and do not open for another account', async () => {
  const e = env();
  const codec = await codecFrom(await createKey(e, 'acc_a', 'data', KEK)), other = await codecFrom(await createKey(e, 'acc_b', 'data', KEK));
  const id = await putFile(e, 'acc_a', codec, text('Secret CV'));
  const [name, bytes] = [...e.STORE_FILES.held][0];
  assert.ok(!Buffer.from(bytes).includes('Secret') && !name.includes('acc_a'));
  assert.equal(new TextDecoder().decode(await getFile(e, 'acc_a', codec, id)), 'Secret CV');
  assert.equal(await getFile(e, 'acc_b', other, id), null);
  await assert.rejects(() => codec.open(bytes, 'another place'));
  assert.notEqual(await codec.hash('example.com/jobs/1'), await other.hash('example.com/jobs/1'));
});

test('after deletion an older copy of the database and of a file cannot be read, also after a new start', async () => {
  const e = env(), kept = storage();
  const codec = await codecFrom(await createKey(e, 'acc_a', 'data', KEK));
  const store = new AccountStore(kept, codec);
  await store.put('texts', {id: 'profile', data: 'Secret Profile'}, {writer: 'mac'});
  for (let i = 0; i < 5; i++) await putFile(e, 'acc_a', codec, text(`Secret CV ${i}`));
  // What a rewind, an export or a leaked copy would hold.
  const oldRow = new Uint8Array(kept.db.prepare('SELECT data FROM texts').get().data);
  const [fileName, oldFile] = [...e.STORE_FILES.held][0];
  assert.deepEqual(await eraseStore(e, 'acc_a', () => store.destroy()), {files: 5});
  assert.equal(e.STORE_KEYS.held.size + e.STORE_FILES.held.size, 0);
  assert.equal(await loadKey(e, 'acc_a', 'data', KEK), null);
  await assert.rejects(() => codecFrom(null), /no data key/);
  // The person comes back: a new key, which opens nothing old, with the very same wrapping secret.
  const again = await codecFrom(await createKey(e, 'acc_a', 'data', KEK));
  await assert.rejects(() => again.open(oldRow, 'texts/profile'));
  await assert.rejects(() => again.open(oldFile, `acc_a|${fileName}`));
});

test('a deletion that fails says so, and running it again finishes it', async () => {
  const e = env();
  await createKey(e, 'acc_a', 'data', KEK);
  await assert.rejects(() => eraseStore(e, 'acc_a', async () => { throw new Error('database away'); }), /database away/);
  assert.equal(e.STORE_KEYS.held.size, 0);   // the keys went first: nothing is readable already
  assert.deepEqual(await eraseStore(e, 'acc_a', async () => {}), {files: 0});
  await createKey(e, 'acc_a', 'data', KEK);
  e.STORE_KEYS.delete = async () => {};
  await assert.rejects(() => destroyKeys(e, 'acc_a'), /could not be deleted/);
});

test('no key is made until the owner has confirmed the secrets are saved; a made one still opens', async () => {
  for (const said of [undefined, 'no', 'on', '']) {
    const e = {...env(), STORE_SECRETS_SAVED: said};
    await assert.rejects(() => createKey(e, 'acc_a', 'data', KEK), /not confirmed/);
    assert.equal(e.STORE_KEYS.held.size, 0);
  }
  const e = env(), made = await createKey(e, 'acc_a', 'data', KEK);
  assert.deepEqual(await createKey({...e, STORE_SECRETS_SAVED: 'no'}, 'acc_a', 'data', KEK), made);
});
