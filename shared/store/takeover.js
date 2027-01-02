// "Use this computer from now on" (spec "Trusted computers"): the writer becomes the asking computer, the store gets a new id, and what a restore would not have given it is removed.
// Invariants: every table, fixed record and key of a store is named in KEPT or REMOVED (or REPLACED), so nothing added later is handed over by default; the vault's key goes first, so a failure
// there changes nothing; one takeover per mailed code; a repeat by the computer that holds the store changes nothing. Run inside the account's object, one call at a time.
// Guard: test/unit/shared/store/takeover.test.js (the lists), test/unit/api/store-takeover.test.js.
import {destroyKey, loadKey} from './keys.js';
import {tellOwner} from './notice.js';
import {migrate} from './schema.js';

export const KEPT = {
  tables: ['applications', 'sections', 'files', 'documents', 'matches', 'interviews', 'insights', 'employers', 'agent_runs', 'cron_runs', 'answers', 'texts', 'settings', 'sends', 'ops', 'meta', 'schema_migrations'],
  texts: ['profile', 'answers', 'knowledge'],
  settings: ['search', 'boards', 'preferences', 'prepare_inputs', 'fill_switches', 'permit_questions', 'unconfirmed_lines', 'forgotten'],
  keys: ['data'],
};
export const REMOVED = {
  tables: ['events', 'conflicts', 'lists', 'vault', 'phones', 'seen', 'staged', 'applied', 'memory'],   // seen: when the computers now out were last awake
  texts: ['sensitive'],
  settings: ['sending', 'phone_apply'],   // phone_apply: asked of computers now out, by phones now disconnected
  keys: ['vault'],
};
export const REPLACED = {tables: ['trusted']};

const json = (status, body) => Response.json(body, {status});

/** `permit` is the id of the mailed code this computer verified lately, or ''. -> a Response: {ok, store} | 403 "sign in" | 409 "no store". */
export async function takeover(env, storage, {account, writer, install, permit, now = new Date()}) {
  if (!(await loadKey(env, account, 'data', env.STORE_KEK))) return json(409, {ok: false, error: 'no store'});
  migrate(storage);
  const rows = (query, ...args) => storage.sql.exec(query, ...args).toArray();
  const trusted = rows('SELECT writer, secret FROM trusted');
  if (!trusted.length) return json(409, {ok: false, error: 'no store'});
  if (trusted.some(row => row.writer === writer.id && row.secret === writer.secret)) return json(200, {ok: true, store: rows("SELECT value FROM meta WHERE name = 'store'")[0]?.value});
  if (!permit || rows('SELECT 1 AS x FROM meta WHERE name = ?', `takeover:${permit}`).length) return json(403, {ok: false, error: 'sign in'});
  for (const purpose of REMOVED.keys) await destroyKey(env, account, purpose);
  const store = crypto.randomUUID();
  storage.transactionSync(() => {
    for (const table of [...REMOVED.tables, ...REPLACED.tables]) rows(`DELETE FROM ${table}`);
    rows("DELETE FROM answers WHERE private = '1'");   // as texts/sensitive: never handed to a computer that only proved the mailbox
    for (const table of ['texts', 'settings']) for (const id of REMOVED[table]) rows(`DELETE FROM ${table} WHERE id = ?`, id);
    rows('INSERT INTO trusted (writer, secret, at) VALUES (?, ?, ?)', writer.id, writer.secret, now.toISOString());
    rows("INSERT INTO meta (name, value) VALUES ('store', ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value", store);
    rows('INSERT INTO meta (name, value) VALUES (?, ?)', `takeover:${permit}`, now.toISOString());
  });
  await tellOwner(env, 'store-taken', install, now);
  return json(200, {ok: true, store});
}
