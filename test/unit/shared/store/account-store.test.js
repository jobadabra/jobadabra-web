// One account's store (shared/store/): its tables and migrations, records sealed at rest, the change log, and one claim per job before a Send.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {AccountStore, RECORD_MAX} from '../../../../shared/store/account-store.js';
import {MIGRATIONS, TABLES, migrate} from '../../../../shared/store/schema.js';

// A Durable Object's ctx.storage over node's SQLite.
function storage() {
  const db = new DatabaseSync(':memory:');
  return {
    db,
    sql: {exec: (query, ...values) => { const statement = db.prepare(query); const rows = statement.columns().length ? statement.all(...values) : (statement.run(...values), []); return {toArray: () => rows.map(r => ({...r}))}; }},
    transactionSync: work => { db.exec('SAVEPOINT t'); try { const out = work(); db.exec('RELEASE t'); return out; } catch (error) { db.exec('ROLLBACK TO t; RELEASE t'); throw error; } },
    deleteAll: async () => { for (const {name} of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) db.exec(`DROP TABLE ${name}`); },
  };
}
// Stands in for the keys (the next PR): XOR is not encryption, it only proves that nothing reaches the database as written.
const flip = bytes => bytes.map(b => b ^ 0x5a);
const codec = {seal: async (bytes, context) => flip(new Uint8Array([...new TextEncoder().encode(`${context}\n`), ...bytes])),
  open: async (sealed, context) => { const plain = flip(sealed), head = new TextEncoder().encode(`${context}\n`); assert.deepEqual(plain.slice(0, head.length), head, 'sealed for another place'); return plain.slice(head.length); },
  hash: async value => `h${Buffer.from(flip(Buffer.from(value))).toString('hex').slice(-60)}`};
const open = (kept = storage()) => ({kept, store: new AccountStore(kept, codec)});
const job = {urlKey: 'example.com/jobs/1', data: {stage: 'Saved', title: 'Secret Title', company: 'Secret Company'}};
const readable = db => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()
  .flatMap(({name}) => db.prepare(`SELECT * FROM ${name}`).all()).flatMap(row => Object.values(row).map(v => (v instanceof Uint8Array ? Buffer.from(v).toString('latin1') : String(v)))).join('\n');

test('there is no store without a codec', () => {
  assert.throws(() => new AccountStore(storage()), /codec/);
  assert.throws(() => new AccountStore(storage(), {seal: codec.seal}), /codec/);
});

test('every record table exists, under the app store\'s names', () => {
  const {kept} = open();
  const tables = new Set(kept.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(r => r.name));
  for (const name of ['applications', 'sections', 'files', 'events', 'matches', 'interviews', 'insights', 'employers', 'agent_runs', 'cron_runs', 'texts', 'settings', 'documents', 'sends', 'vault', 'conflicts', 'ops']) assert.ok(tables.has(name), name);
});

test('a migration runs once, the next step alone runs on an older database, a failed step leaves nothing, a newer database is refused', () => {
  const kept = storage();
  assert.equal(migrate(kept), MIGRATIONS.length);
  assert.equal(migrate(kept), MIGRATIONS.length);
  assert.equal(migrate(kept, [...MIGRATIONS, ['ALTER TABLE vault ADD COLUMN note TEXT']]), MIGRATIONS.length + 1);
  assert.throws(() => migrate(kept, [...MIGRATIONS, ['x'], ['CREATE TABLE half (a)', 'not sql']]));
  assert.equal(kept.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'half'").get().n, 0);
  assert.throws(() => migrate(kept), new RegExp(`knows ${MIGRATIONS.length}$`));
});

test('nothing of the content or of the job link is readable in the database', async () => {
  const {kept, store} = open();
  const made = await store.put('applications', {id: 'a1', ...job}, {writer: 'mac'});
  await store.put('sections', {data: {app_id: 'a1', name: 'Application kit', markdown: 'Secret Kit'}}, {writer: 'mac'});
  await store.put('texts', {id: 'profile', data: 'Secret Profile'}, {writer: 'mac'});
  await store.put('documents', {data: {name: 'cv.pdf', r2: 'x1'}}, {writer: 'mac'});
  await store.claimSend(job.urlKey, {writer: 'mac'});
  assert.equal(made.ok, true);
  const seen = readable(kept.db);
  for (const word of ['Secret', 'example.com', 'Application kit', 'cv.pdf']) assert.ok(!seen.includes(word), word);
  assert.equal((await store.byLink('applications', job.urlKey)).data.title, 'Secret Title');
  assert.equal((await store.get('texts', 'profile')).data, 'Secret Profile');
});

test('a clear column and an id take no free text', async () => {
  const {store} = open();
  await assert.rejects(() => store.put('applications', {id: 'a1', urlKey: 'k', data: {stage: 'Senior engineer at Example AG, Zurich and more'}}, {writer: 'mac'}), /kept readable/);
  await assert.rejects(() => store.put('applications', {id: 'https://example.com/1', ...job}, {writer: 'mac'}), /no such id/);
  await assert.rejects(() => store.put('texts', {id: 'diary', data: 'x'}, {writer: 'mac'}), /no such id/);
  await assert.rejects(() => store.put('vault', {id: 'gmail', data: 'x'}, {writer: 'mac'}), /no table/);
  await assert.rejects(() => store.list('applications', {title: 'x'}), /narrowed/);
});

test('a filter finds a yes/no column as it was written', async () => {
  const {store} = open();
  await store.put('employers', {id: 'e1', data: {name: 'Example AG', active: true}}, {writer: 'mac'});
  await store.put('employers', {id: 'e2', data: {name: 'Other AG', active: false}}, {writer: 'mac'});
  assert.deepEqual((await store.list('employers', {active: true})).map(r => r.id), ['e1']);
  assert.deepEqual((await store.list('employers', {active: false})).map(r => r.id), ['e2']);
});

test('a column with a shape refuses anything else, and a record needs data', async () => {
  const {store} = open();
  await assert.rejects(() => store.put('insights', {id: 'i1', data: {day: 'Example AG', category: 'tip'}}, {writer: 'mac'}), /kept readable/);
  await assert.rejects(() => store.put('events', {id: 'v1', data: {app_id: 'Senior Engineer', kind: 'reply'}}, {writer: 'mac'}), /kept readable/);
  await assert.rejects(() => store.put('interviews', {id: 'n1'}, {writer: 'mac'}), /needs data/);
  await assert.rejects(() => store.put('texts', {id: 'profile', data: undefined}, {writer: 'mac'}), /needs data/);
  assert.equal((await store.put('cron_runs', {id: 'r1', data: {kind: 'search', started_at: '2026-12-30T10:00:00.000Z'}}, {writer: 'mac'})).ok, true);
  assert.deepEqual((await store.changes()).changes.map(c => c.id), ['r1']);
});

test('one live record per job link, and a record over the size limit is refused', async () => {
  const {store} = open();
  await store.put('applications', {id: 'a1', ...job}, {writer: 'mac'});
  const twice = await store.put('applications', {id: 'a2', ...job}, {writer: 'mac'});
  assert.deepEqual([twice.ok, twice.error, twice.current.id], [false, 'taken', 'a1']);
  await store.remove('applications', 'a1', {writer: 'mac'});
  assert.equal((await store.put('applications', {id: 'a2', ...job}, {writer: 'mac'})).ok, true);
  await assert.rejects(() => store.put('texts', {id: 'profile', data: 'x'.repeat(RECORD_MAX)}, {writer: 'mac'}), /over/);
});

test('the server never writes over a newer record', async () => {
  const {store} = open();
  const first = await store.put('applications', {id: 'a1', ...job}, {writer: 'mac'});
  await store.put('applications', {id: 'a1', ...job, data: {...job.data, notes: 'mine'}}, {writer: 'mac'});
  await assert.rejects(() => store.put('applications', {id: 'a1', ...job}, {writer: 'server'}), /rev it has read/);
  const late = await store.put('applications', {id: 'a1', ...job}, {writer: 'server', base: first.rev});
  assert.deepEqual([late.ok, late.error, late.current.data.notes, late.current.writer], [false, 'moved', 'mine', 'mac']);
  assert.equal((await store.remove('applications', 'a1', {writer: 'server', base: first.rev})).error, 'moved');
  const fresh = await store.put('applications', {id: 'a1', ...job}, {writer: 'server', base: late.current.rev});
  assert.equal(fresh.ok, true);
  assert.equal((await store.put('applications', {id: 'a9', urlKey: 'k9', data: {}}, {writer: 'server', base: 0})).ok, true);
});

test('the change log pages through everything after a number, deletes and claims included, never the vault', async () => {
  const {kept, store} = open();
  await store.put('applications', {id: 'a1', ...job}, {writer: 'mac'});
  await store.put('texts', {id: 'profile', data: 'p'}, {writer: 'mac'});
  await store.remove('applications', 'a1', {writer: 'mac'});
  await store.claimSend(job.urlKey, {writer: 'server'});
  kept.db.exec("INSERT INTO vault (name, data, at) VALUES ('gmail', x'00', 'now')");
  const first = await store.changes(0, 2), rest = await store.changes(first.rev, 2);
  assert.deepEqual([first.more, rest.more], [true, false]);
  assert.deepEqual([...first.changes, ...rest.changes].map(c => [c.table, c.deleted ?? c.state]), [['texts', false], ['applications', true], ['sends', 'claimed']]);
  assert.equal(first.changes[1].data, null);
  assert.deepEqual(await store.changes(rest.rev), {changes: [], rev: rest.rev, more: false});
});

test('one claim per job: two cannot both send, only a failure before Send frees it', async () => {
  const {store} = open();
  const [a, b] = await Promise.all([store.claimSend('k', {writer: 'mac'}), store.claimSend('k', {writer: 'server'})]);
  assert.deepEqual([a.ok, b.ok].sort(), [false, true]);
  const {claim} = a.ok ? a : b;
  assert.equal((await store.finishSend('k', 'not-the-claim', 'unknown')).ok, false);
  assert.equal((await store.finishSend('k', claim, 'failed_before_send')).ok, true);
  const again = await store.claimSend('k', {writer: 'mac'});
  assert.equal(again.ok, true);
  await store.finishSend('k', again.claim, 'unknown');
  assert.deepEqual(await store.claimSend('k', {writer: 'server'}), {ok: false, state: 'unknown'});
  assert.equal((await store.finishSend('k', again.claim, 'failed_before_send')).ok, false);
  // A proof of sending needs no claim and wins over any word before it; nothing after it changes it.
  assert.equal((await store.finishSend('k', 'not-the-claim', 'sent')).ok, true);
  for (const end of ['unknown', 'failed_before_send']) assert.equal((await store.finishSend('k', again.claim, end)).ok, false);
  assert.deepEqual(await store.claimSend('k', {writer: 'mac', by: 'person'}), {ok: false, state: 'sent'});
});

test('in the account store too, "not sent" is for the person\'s own Send; computers seen keep the newest', async () => {
  const {store} = open();
  const first = await store.claimSend('n', {writer: 'server', attempt: 'one'});
  await store.finishSend('n', first.claim, 'unknown');
  assert.deepEqual(await store.answerNotSent('n', 'one'), {ok: true});
  assert.deepEqual(await store.claimSend('n', {writer: 'server'}), {ok: false, state: 'not_sent'});
  const own = await store.claimSend('n', {writer: 'mac', by: 'person', attempt: 'two'});
  assert.deepEqual(await store.answerNotSent('n', 'one'), {ok: false}, 'the old answer again frees nothing of the newer claim');
  assert.equal((await store.finishSend('n', own.claim, 'failed_before_send')).ok, true);
  assert.deepEqual(await store.claimSend('n', {writer: 'server'}), {ok: false, state: 'not_sent'});
  assert.equal(store.lastSeen(), '');
  store.computerSeen('one');
  const seen = store.lastSeen();
  store.computerSeen('two');
  assert.equal(store.lastSeen() >= seen && !!seen, true);
});

test('destroy leaves no table and no row', async () => {
  const {kept, store} = open();
  await store.put('applications', {id: 'a1', ...job}, {writer: 'mac'});
  await store.destroy();
  assert.equal(kept.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table'").get().n, 0);
  assert.ok(Object.keys(TABLES).length > 0);
});

// Guard: data — the owner's database is the only whole copy. The step this adds must leave every record readable; and a site rolled back past it refuses the database until it is rolled forward.
test('a database filled by the schema that is live today (9 steps) moves to this one with every record readable, and the older code then refuses it', async () => {
  const LIVE = 9, kept = storage(), old = new AccountStore(kept, codec, {migrations: MIGRATIONS.slice(0, LIVE)});
  const written = [
    await old.put('applications', {id: 'app-1', ...job}, {writer: 'mac'}),
    await old.put('matches', {urlKey: 'example.com/jobs/2', data: {status: 'Open', url: 'https://example.com/jobs/2'}}, {writer: 'mac'}),
    await old.put('texts', {id: 'profile', data: {markdown: 'Made-up profile'}}, {writer: 'mac'}),
    await old.put('settings', {id: 'search', data: {roles: ['Nurse']}}, {writer: 'mac'}),
  ];
  assert.ok(written.every(each => each.ok));
  const tables = ['applications', 'matches', 'texts', 'settings'], everything = async store => Promise.all(tables.map(table => store.list(table)));
  const before = await everything(old), revs = (await old.changes(0)).changes.length;
  const now = new AccountStore(kept, codec);
  assert.equal(now.version, MIGRATIONS.length);
  assert.deepEqual(await everything(now), before);
  assert.equal((await now.changes(0)).changes.length, revs);
  assert.equal(now.storeId(), old.storeId());
  assert.throws(() => new AccountStore(kept, codec, {migrations: MIGRATIONS.slice(0, LIVE)}), /this code knows 9/);
});
