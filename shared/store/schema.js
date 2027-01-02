// The tables of one account's database and their migrations (spec docs/superpowers/specs/2026-12-30-server-store-design.md).
// Names follow the app's store (jobadabra src/stores/base.py and sqlite.py), so a record means the same on both sides.
// Invariants: a shipped migration is never edited, a change is a new step; everything personal is inside the sealed `data`; a clear column holds only ids,
// fixed words and times; `person_at` is when the person themselves set the row's stage or status (null: not known) and never leaves but as an age (sync.js);
// `rev` is the account's change number; `writer` is who wrote the row last (`by` is an SQL word).

/** Every column each record table needs beside its own: the sealed record, the change number, the last writer, the tombstone mark. */
const COMMON = 'data BLOB, rev INTEGER NOT NULL, writer TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0';

/**
 * The record tables. `clear` copies these fields of the record into their own columns; `hashed` maps a column to the field whose keyed hash it holds;
 * `unique` is a hashed column only one live record may hold; `idFrom` names what the id is made of when the caller gives none:
 * 'key' (the job link's hash), 'name' (the name's hash), 'fixed' (the id is a fixed word), 'part' (the job's id and the name's hash).
 */
export const TABLES = {
  applications: {clear: ['stage'], hashed: {url_hash: 'urlKey'}, unique: 'url_hash'},
  sections: {clear: ['app_id'], hashed: {name_hash: 'name'}, idFrom: 'part'},
  files: {clear: ['app_id'], hashed: {name_hash: 'name'}, idFrom: 'part'},
  documents: {clear: [], hashed: {name_hash: 'name'}, idFrom: 'name'},
  events: {clear: ['app_id', 'kind'], hashed: {source_hash: 'source_id'}},
  matches: {clear: ['status'], hashed: {url_hash: 'urlKey'}, unique: 'url_hash', idFrom: 'key'},
  interviews: {clear: ['app_id'], hashed: {}},
  insights: {clear: ['day', 'category'], hashed: {}},
  employers: {clear: ['active'], hashed: {name_hash: 'name'}, unique: 'name_hash'},
  agent_runs: {clear: ['ats'], hashed: {}},
  cron_runs: {clear: ['kind', 'started_at'], hashed: {}},
  texts: {clear: [], hashed: {}, idFrom: 'fixed', ids: ['profile', 'answers', 'knowledge', 'sensitive']},
  settings: {clear: [], hashed: {}, idFrom: 'fixed', ids: ['search', 'boards', 'preferences', 'sending', 'prepare_inputs', 'fill_switches', 'permit_questions', 'unconfirmed_lines', 'forgotten', 'phone_apply']},
  conflicts: {clear: [], hashed: {}},   // the losing side of a sync conflict, kept for the person to read (shared/store/sync.js)
  lists: {clear: [], hashed: {}},   // what only the computer can work out for the phone: Focus, and each application's step (phone-lists.js)
};

/** The one field of a table where the newer of two persons' changes can matter: {table: its clear column}. */
export const PERSON_FIELD = {applications: 'stage', matches: 'status'};

const columnsOf = table => [...table.clear, ...Object.keys(table.hashed)];
const createRecordTable = (name, table) => `CREATE TABLE ${name} (id TEXT PRIMARY KEY, ${columnsOf(table).map(c => `${c} TEXT, `).join('')}${COMMON})`;

/** The migration steps in order; step n+1 brings a database at version n up to date. */
export const MIGRATIONS = [
  [
    ...Object.entries(TABLES).filter(([name]) => !['conflicts', 'lists'].includes(name)).flatMap(([name, table]) => [
      createRecordTable(name, table),
      `CREATE INDEX ${name}_rev ON ${name}(rev)`,
      ...(table.unique ? [`CREATE UNIQUE INDEX ${name}_live ON ${name}(${table.unique}) WHERE deleted = 0`] : []),
    ]),
    'CREATE TABLE sends (url_hash TEXT PRIMARY KEY, state TEXT NOT NULL, claim TEXT NOT NULL, rev INTEGER NOT NULL, writer TEXT NOT NULL, at TEXT NOT NULL)',
    'CREATE INDEX sends_rev ON sends(rev)',
    'CREATE TABLE vault (name TEXT PRIMARY KEY, data BLOB NOT NULL, at TEXT NOT NULL)',
    'CREATE TABLE meta (name TEXT PRIMARY KEY, value INTEGER NOT NULL)',
    "INSERT INTO meta (name, value) VALUES ('rev', 0)",
  ],
  [
    createRecordTable('conflicts', TABLES.conflicts),
    'CREATE INDEX conflicts_rev ON conflicts(rev)',
    'CREATE TABLE ops (id TEXT PRIMARY KEY, result TEXT NOT NULL, at TEXT NOT NULL)',   // pushes already applied; `result` holds ids, revs and field names only
  ],
  ['CREATE TABLE trusted (install TEXT PRIMARY KEY, at TEXT NOT NULL)'],   // the computers that may read and write this store; never synced
  [
    createRecordTable('lists', TABLES.lists),
    'CREATE INDEX lists_rev ON lists(rev)',
    'CREATE TABLE phones (id TEXT PRIMARY KEY, at TEXT NOT NULL)',   // the phones a trusted computer gave the account's lists to; never synced
  ],
  // The one computer that writes is known by its own writer id and the hash of its own secret, not by the install number, which a copy of the app's data carries along.
  ['DROP TABLE trusted', 'CREATE TABLE trusted (writer TEXT PRIMARY KEY, secret TEXT NOT NULL, at TEXT NOT NULL)'],
  ['CREATE TABLE seen (install TEXT PRIMARY KEY, at TEXT NOT NULL)', 'ALTER TABLE sends ADD COLUMN attempt TEXT'],   // when each computer last said it is awake, for the handover to our server; never synced
  ['ALTER TABLE sends ADD COLUMN call TEXT'],   // which request holds a claim, so only it can take it back (account-store.js claimSend); never synced
  Object.keys(PERSON_FIELD).map(table => `ALTER TABLE ${table} ADD COLUMN person_at TEXT`),
  [   // a run on our server (run.js): the parts of a save not committed yet, and what the search remembers; neither is ever synced
    'CREATE TABLE staged (kind TEXT NOT NULL, save TEXT NOT NULL, part INTEGER NOT NULL, data BLOB NOT NULL, at TEXT NOT NULL, PRIMARY KEY (kind, save, part))',
    'CREATE TABLE applied (kind TEXT NOT NULL, save TEXT NOT NULL, data BLOB NOT NULL, at TEXT NOT NULL, PRIMARY KEY (kind, save))',
    'CREATE TABLE memory (tbl TEXT NOT NULL, id TEXT NOT NULL, data BLOB NOT NULL, PRIMARY KEY (tbl, id))',
  ],
  // The runs of our server that may read this store to prepare one job, while they last (prepare-run.js); never synced.
  ['CREATE TABLE runs (run TEXT PRIMARY KEY, job TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT \'prepare\', ends TEXT NOT NULL, stamp TEXT, calls INTEGER NOT NULL DEFAULT 0)',
   'CREATE TABLE prepare_days (day TEXT NOT NULL, job TEXT NOT NULL, calls INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, job))',
   'CREATE TABLE fill_days (day TEXT NOT NULL, job TEXT NOT NULL, calls INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, job))'],
];

/** Brings the database to the latest version, each step in one transaction. -> the version. Throws on a database newer than this code. */
export function migrate(storage, migrations = MIGRATIONS) {
  storage.sql.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, at TEXT NOT NULL)');
  const done = storage.sql.exec('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations').toArray()[0].v;
  if (done > migrations.length) throw new Error(`the database is at version ${done}, this code knows ${migrations.length}`);
  for (let step = done; step < migrations.length; step++) storage.transactionSync(() => {
    for (const statement of migrations[step]) storage.sql.exec(statement);
    storage.sql.exec('INSERT INTO schema_migrations (version, at) VALUES (?, ?)', step + 1, new Date().toISOString());
  });
  return migrations.length;
}
