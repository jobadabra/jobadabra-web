// One account's store: what a Durable Object holds for one person (spec docs/superpowers/specs/2026-12-30-server-store-design.md). Nothing binds it yet: no route, no Durable Object, no switch.
// `storage` is a Durable Object's `ctx.storage` (sql.exec, transactionSync, deleteAll); `codec` is what keeps the content unreadable:
//   seal(bytes, context) -> sealed bytes; open(sealed, context) -> bytes; hash(string) -> string (keyed, so it says nothing without the account's key).
// Invariants: no codec, no store; content and lookup words are sealed or hashed before they reach the database; every await is done before the one
// transaction that checks and writes (another request can run during an await, never inside the transaction). A column is readable only where the app writes an
// id, a time or one of its own fixed words: the shape check below keeps an address or a sentence out, not a short title, so never list a field as clear for being short.
// A stage, status or kind can also be named by the person: a name that is not shaped as a fixed word stays sealed, and its column holds '~' and its keyed hash. To
// every reader of the column that is an unknown word, never '' (no stage yet, not sent).
// Guard: test/unit/shared/store/account-store.test.js.
import {PERSON_FIELD, MIGRATIONS, TABLES, migrate} from './schema.js';

export const RECORD_MAX = 1024 * 1024;   // Cloudflare refuses a value over 8 MB; a record stays far below it
export const PAGE_MAX = 500;
export const WRITERS = ['mac', 'server', 'phone'];
const ID = /^[A-Za-z0-9_:-]{1,128}$/;
const WORD = /^[\p{L}\p{N} _.+-]{0,30}$/u;   // one of the app's fixed words
// The columns whose value has a narrower shape than a word; empty is always allowed.
const SHAPES = {app_id: ID, active: /^[01]$/, day: /^\d{4}-\d{2}-\d{2}$/, started_at: /^\d{4}-\d{2}-\d{2}[T ][\d:.+Z-]{4,20}$/};
// How a value stands in its column, when written and when asked for: the same both ways, or a filter finds nothing.
const cell = value => (typeof value === 'boolean' ? String(Number(value)) : String(value ?? ''));
const SEND_ENDS = ['sent', 'unknown', 'failed_before_send'];
const encode = value => new TextEncoder().encode(JSON.stringify(value));
const decode = bytes => JSON.parse(new TextDecoder().decode(bytes));

/** The record itself is wrong: sending it again cannot help. Any other error may pass. */
export class BadRecord extends Error {}

export class AccountStore {
  /** Opens (and migrates) the account's database. Throws without a codec. */
  constructor(storage, codec, {now = () => new Date(), migrations = MIGRATIONS} = {}) {
    if (!codec?.seal || !codec.open || !codec.hash) throw new Error('an account store needs a codec: nothing is kept readable');
    this.storage = storage;
    this.codec = codec;
    this.now = now;
    this.version = migrate(storage, migrations);
  }

  rows(query, ...values) { return this.storage.sql.exec(query, ...values).toArray(); }

  /** This store's own random id, made the first time it is asked for: a store that was deleted and made again has another. */
  storeId() {
    this.storage.sql.exec("INSERT OR IGNORE INTO meta (name, value) VALUES ('store', ?)", crypto.randomUUID());
    return this.rows("SELECT value FROM meta WHERE name = 'store'")[0].value;
  }

  nextRev() { return this.rows("UPDATE meta SET value = value + 1 WHERE name = 'rev' RETURNING value")[0].value; }

  spec(table) {
    if (!Object.hasOwn(TABLES, table)) throw new BadRecord(`no table ${table}`);
    return TABLES[table];
  }

  // How a value stands in its clear column, written or asked for. Why (2 Jan 2027): a name the person typed ("Call (2nd)", an emoji) was refused, so their move failed.
  // Hashed, not emptied: two such names must still differ (`put`'s person time).
  async standing(column, value) {
    const word = cell(value);
    return !word || (SHAPES[column] || WORD).test(word) ? word : `~${await this.codec.hash(word)}`;
  }

  // The id and the columns of one record, hashed where the column says so.
  async place(table, {id, urlKey, data}) {
    const spec = this.spec(table), columns = {};
    for (const column of spec.clear) {
      const word = cell(data?.[column]), shape = SHAPES[column];
      const fits = !word || (shape || WORD).test(word);
      if (!fits && shape) throw new BadRecord(`${table}.${column} is kept readable and takes an id or a time`);
      columns[column] = await this.standing(column, word);
    }
    for (const [column, field] of Object.entries(spec.hashed)) {
      const value = field === 'urlKey' ? urlKey : data?.[field];
      if (!value && (field === 'urlKey' || field === 'name')) throw new BadRecord(`${table} needs ${field}`);
      columns[column] = value ? await this.codec.hash(String(value)) : '';
    }
    let key = id;
    // A list row's own id can be a plain hash of a job's link (the computer's Focus step ids), which a copy of the database could be matched against public adverts. Only its keyed hash is kept.
    const listed = table === 'lists' && /^(focus|applying):(.+)$/.exec(String(id));
    if (listed) key = `${listed[1]}:${await this.codec.hash(listed[2])}`;
    // A caller's own id is kept (the same everywhere, contract); a row made before, under the link's hash, keeps that one. One live row per link either way.
    if (spec.idFrom === 'key') key = id && !this.rows(`SELECT 1 AS n FROM ${table} WHERE id = ? AND deleted = 0`, columns.url_hash).length ? id : columns.url_hash;
    if (spec.idFrom === 'name') key = columns.name_hash;
    if (spec.idFrom === 'part') key = `${columns.app_id}:${columns.name_hash}`;
    if (!ID.test(String(key ?? '')) || (spec.ids && !spec.ids.includes(key))) throw new BadRecord(`${table} takes no such id`);
    return {id: String(key), columns};
  }

  async unseal(table, row) {
    if (!row || row.deleted || !row.data) return null;
    return decode(await this.codec.open(new Uint8Array(row.data), `${table}/${row.id}`));
  }

  async shown(table, row) { return {table, id: row.id, rev: row.rev, writer: row.writer, deleted: !!row.deleted, data: await this.unseal(table, row)}; }

  /**
   * Keeps one record. `base`: the rev the writer last saw (0 = there was none); when it no longer matches, nothing is written.
   * The server must name its base, so it never writes over something newer. -> {ok, id, rev} | {ok: false, error: 'moved' | 'taken', current}.
   * `record.personAt`: when the person set this stage or status. A value that changes without it has no person's time; one that stays keeps the later of the two.
   */
  async put(table, record, {writer, base} = {}) {
    if (!WRITERS.includes(writer)) throw new Error('who is writing?');
    if (writer === 'server' && !Number.isInteger(base)) throw new Error('the server writes from a rev it has read');
    const {id, columns} = await this.place(table, record);
    if (JSON.stringify(record.data) === undefined) throw new BadRecord(`${table}: a record needs data`);
    const sealed = await this.codec.seal(encode(record.data), `${table}/${id}`);
    if (sealed.byteLength > RECORD_MAX) throw new BadRecord(`${table}: the record is over ${RECORD_MAX} bytes`);
    const names = Object.keys(columns), field = PERSON_FIELD[table];
    const result = this.storage.transactionSync(() => {
      const held = this.rows(`SELECT * FROM ${table} WHERE id = ?`, id)[0];
      if (Number.isInteger(base) && base !== (held && !held.deleted ? held.rev : 0)) return {error: 'moved', row: held};
      const unique = this.spec(table).unique;
      const other = unique && this.rows(`SELECT * FROM ${table} WHERE ${unique} = ? AND deleted = 0 AND id != ?`, columns[unique], id)[0];
      if (other) return {error: 'taken', row: other};
      const rev = this.nextRev(), timed = field ? ['person_at'] : [], set = [...names, ...timed, 'data', 'rev', 'writer', 'deleted'];
      const before = held && !held.deleted ? held : null;
      const stays = before && before[field] === columns[field];
      const personAt = stays && !(record.personAt > (before.person_at ?? '')) ? before.person_at : record.personAt ?? null;
      this.storage.sql.exec(`INSERT INTO ${table} (id, ${set.join(', ')}) VALUES (?, ${set.map(() => '?').join(', ')}) ON CONFLICT (id) DO UPDATE SET ${set.map(c => `${c} = excluded.${c}`).join(', ')}`,
        id, ...names.map(n => columns[n]), ...timed.map(() => personAt), sealed, rev, writer, 0);
      return {rev};
    });
    if (result.error) return {ok: false, error: result.error, current: result.row ? await this.shown(table, result.row) : null};
    return {ok: true, id, rev: result.rev};
  }

  /** When the person set this record's stage or status, or null. */
  personAt(table, id) {
    return PERSON_FIELD[table] ? this.rows(`SELECT person_at FROM ${table} WHERE id = ? AND deleted = 0`, String(id))[0]?.person_at ?? null : null;
  }

  /** One live record, or null. */
  async get(table, id) {
    this.spec(table);
    const row = this.rows(`SELECT * FROM ${table} WHERE id = ? AND deleted = 0`, String(id))[0];
    return row ? this.shown(table, row) : null;
  }

  /** The live records, oldest change first; `where` narrows by a clear column only (content is not searchable in the database). */
  async list(table, where = {}) {
    const spec = this.spec(table), names = Object.keys(where);
    if (names.some(n => !spec.clear.includes(n))) throw new Error(`${table} can only be narrowed by ${spec.clear.join(', ') || 'nothing'}`);
    const rows = this.rows(`SELECT * FROM ${table} WHERE deleted = 0${names.map(n => ` AND ${n} = ?`).join('')} ORDER BY rev`, ...await Promise.all(names.map(n => this.standing(n, where[n]))));
    return Promise.all(rows.map(row => this.shown(table, row)));
  }

  /** The job's record by its normalised link, or null. */
  async byLink(table, urlKey) {
    if (this.spec(table).unique !== 'url_hash') throw new Error(`${table} is not looked up by a job link`);
    const row = this.rows(`SELECT * FROM ${table} WHERE url_hash = ? AND deleted = 0`, await this.codec.hash(urlKey))[0];
    return row ? this.shown(table, row) : null;
  }

  /** Deletes one record: the content goes, the tombstone and its rev stay so another computer learns of it. -> {ok, rev} | {ok: false, error}. */
  async remove(table, id, {writer, base} = {}) {
    this.spec(table);
    if (!WRITERS.includes(writer)) throw new Error('who is writing?');
    if (writer === 'server' && !Number.isInteger(base)) throw new Error('the server writes from a rev it has read');
    const result = this.storage.transactionSync(() => {
      const held = this.rows(`SELECT * FROM ${table} WHERE id = ? AND deleted = 0`, String(id))[0];
      if (!held) return {error: 'gone'};
      if (Number.isInteger(base) && base !== held.rev) return {error: 'moved', row: held};
      const rev = this.nextRev();
      this.storage.sql.exec(`UPDATE ${table} SET data = NULL, deleted = 1, rev = ?, writer = ? WHERE id = ?`, rev, writer, held.id);
      return {rev};
    });
    if (result.error) return {ok: false, error: result.error, current: result.row ? await this.shown(table, result.row) : null};
    return {ok: true, rev: result.rev};
  }

  /**
   * Everything after change `since`, tombstones and send claims included, oldest first. -> {changes, rev, more}; ask again from `rev` while `more`.
   * From 0 it is the whole store (a restore). The vault is never part of it.
   */
  async changes(since = 0, limit = PAGE_MAX) {
    const size = Math.max(1, Math.min(PAGE_MAX, Math.floor(limit) || PAGE_MAX)), from = Math.max(0, Math.floor(since) || 0);
    const found = [];
    for (const table of [...Object.keys(TABLES), 'sends']) for (const row of this.rows(`SELECT * FROM ${table} WHERE rev > ? ORDER BY rev LIMIT ?`, from, size + 1)) found.push({table, row});
    found.sort((a, b) => a.row.rev - b.row.rev);
    const page = found.slice(0, size);
    const changes = await Promise.all(page.map(({table, row}) => (table === 'sends'
      ? {table, id: row.url_hash, rev: row.rev, writer: row.writer, state: row.state, at: row.at}
      : this.shown(table, row))));
    return {changes, rev: page.length ? page.at(-1).row.rev : from, more: found.length > size};
  }

  /**
   * Takes the one right to press Send for a job, before anything is pressed. -> {ok: true, claim} | {ok: false, state}.
   * Only a claim that ended `failed_before_send` can be taken again, or, by the person's own press (`by` 'person'), one they answered "not sent".
   * This covers the life of the store. TODO(AI): the D1 ledger that survives deletion, written before a claim is granted, comes with the first route that claims (30 Dec 2026)
   */
  async claimSend(urlKey, {writer, by, attempt = null, call = null} = {}) {
    if (!urlKey || !WRITERS.includes(writer)) throw new Error('a claim needs the job and who asks');
    const job = await this.codec.hash(urlKey), claim = crypto.randomUUID(), at = this.now().toISOString();
    return this.storage.transactionSync(() => {
      const held = this.rows('SELECT state, claim, writer, attempt, call FROM sends WHERE url_hash = ?', job)[0];
      // The same attempt of the same computer asking again (its answer was lost) gets its own open claim back, and from now only this request can take it back.
      const holder = call ? call.slice(0, call.indexOf('/') + 1) : '';
      if (attempt && held?.attempt === attempt && held.writer === writer && (held.call ?? '').startsWith(holder) && (held.state === 'claimed' || held.state === 'claimed_by_person')) {
        this.storage.sql.exec('UPDATE sends SET call = ?, at = ? WHERE url_hash = ?', call, at, job);
        return {ok: true, claim: held.claim};
      }
      const again = by === 'person' && held?.state === 'not_sent';
      if (held && held.state !== 'failed_before_send' && !again) return {ok: false, state: held.state};
      this.storage.sql.exec('INSERT INTO sends (url_hash, state, claim, rev, writer, at, attempt, call) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (url_hash) DO UPDATE SET state = excluded.state, claim = excluded.claim, rev = excluded.rev, writer = excluded.writer, at = excluded.at, attempt = excluded.attempt, call = excluded.call',
        job, again ? 'claimed_by_person' : 'claimed', claim, this.nextRev(), writer, at, attempt, call);
      return {ok: true, claim};
    });
  }

  /** How the claimed Send ended: 'sent', 'unknown' or 'failed_before_send'. 'sent' is a proof and is written whatever is there. Any other end is for the holder of the claim, only once:
   *  named by the claim's id, or by its attempt and writer when the answer with the id was lost. -> {ok}. */
  async finishSend(urlKey, claim, state, {attempt = null, writer = 'server', call = null} = {}) {
    if (!SEND_ENDS.includes(state)) throw new Error('a send ends as sent, unknown or failed_before_send');
    const job = await this.codec.hash(urlKey), at = this.now().toISOString();
    return this.storage.transactionSync(() => {
      if (state === 'sent') {
        if (this.rows('SELECT state FROM sends WHERE url_hash = ?', job)[0]?.state !== 'sent') this.storage.sql.exec("INSERT INTO sends (url_hash, state, claim, rev, writer, at, attempt) VALUES (?, 'sent', ?, ?, ?, ?, ?) ON CONFLICT (url_hash) DO UPDATE SET state = 'sent', rev = excluded.rev, writer = excluded.writer, at = excluded.at, attempt = excluded.attempt",
          job, claim || '', this.nextRev(), writer, at, attempt);
        return {ok: true};
      }
      const held = this.rows("SELECT claim, state, writer, attempt, call FROM sends WHERE url_hash = ? AND state IN ('claimed', 'claimed_by_person')", job)[0];
      if (!held || !(claim ? held.claim === claim : attempt && held.attempt === attempt && held.writer === writer)) return {ok: false};
      if (state === 'failed_before_send' && (held.call ?? null) !== call) return {ok: false};   // another request has asked for this claim since
      // The person's own press that pressed nothing stays theirs.
      const ends = state === 'failed_before_send' && held.state === 'claimed_by_person' ? 'not_sent' : state;
      this.storage.sql.exec('UPDATE sends SET state = ?, rev = ?, at = ? WHERE url_hash = ?', ends, this.nextRev(), at, job);
      return {ok: true};
    });
  }

  /** The open or unproven claim of the job: {attempt, at, call} or null. */
  async heldClaim(urlKey) {
    return this.rows("SELECT attempt, at, call FROM sends WHERE url_hash = ? AND state IN ('claimed', 'claimed_by_person', 'unknown')", await this.codec.hash(urlKey))[0] ?? null;
  }

  /** The person answered "No, it was not sent" about `attempt`. -> {ok}; false when that attempt's claim is not open or unproven: an answer repeated later frees no newer claim. */
  async answerNotSent(urlKey, attempt, was = null) {
    const job = await this.codec.hash(urlKey), at = this.now().toISOString();
    return this.storage.transactionSync(() => {
      const held = this.rows("SELECT call, at FROM sends WHERE url_hash = ? AND attempt = ? AND state IN ('claimed', 'claimed_by_person', 'unknown')", job, String(attempt || ''))[0];
      // `was` {call, at}: only the claim exactly as it was read (shared/store/sent.js).
      if (!held || (was && ((held.call ?? null) !== (was.call ?? null) || held.at !== was.at))) return {ok: false};
      this.storage.sql.exec("UPDATE sends SET state = 'not_sent', rev = ?, at = ? WHERE url_hash = ?", this.nextRev(), at, job);
      return {ok: true};
    });
  }

  /** A computer said it is awake with the app open; the time is ours. */
  computerSeen(install) { this.storage.sql.exec('INSERT INTO seen (install, at) VALUES (?, ?) ON CONFLICT (install) DO UPDATE SET at = excluded.at', install, this.now().toISOString()); }
  /** When any computer of the account last said so, or ''. */
  lastSeen() { return this.rows('SELECT MAX(at) AS at FROM seen')[0]?.at ?? ''; }
  /** {install: when that computer last said so}. */
  computersSeen() { return Object.fromEntries(this.rows('SELECT install, at FROM seen').map(row => [row.install, row.at])); }

  /** The state of the send claim on the job this application record is for, or null. By the record's own link, never one a caller names. */
  async sendState(id) { return this.rows('SELECT s.state FROM applications a JOIN sends s ON s.url_hash = a.url_hash WHERE a.id = ?', String(id))[0]?.state ?? null; }
  async linkOf(id, urlKey) { return this.rows('SELECT url_hash FROM applications WHERE id = ?', String(id))[0]?.url_hash === await this.codec.hash(String(urlKey)); }

  /** What a push with this opId answered before, or null. */
  async opResult(opId) { const row = this.rows('SELECT result FROM ops WHERE id = ?', opId)[0]; return row ? JSON.parse(row.result) : null; }
  async keepOp(opId, result) { this.storage.sql.exec('INSERT OR IGNORE INTO ops (id, result, at) VALUES (?, ?, ?)', opId, JSON.stringify(result), this.now().toISOString()); }

  /** Gives or takes back a phone's view of the account's lists. */
  phone(id, allow) {
    if (allow) this.storage.sql.exec('INSERT INTO phones (id, at) VALUES (?, ?) ON CONFLICT (id) DO NOTHING', id, this.now().toISOString());
    else this.storage.sql.exec('DELETE FROM phones WHERE id = ?', id);
  }

  phoneAllowed(id) { return !!this.rows('SELECT 1 AS x FROM phones WHERE id = ?', id)[0]; }

  /** True when this is the computer that writes. The first one to ask, while there is none, becomes it (never with `claim` false) (spec "Trusted computers"); in one transaction, so two cannot both be first. */
  async trust({id, secret}, {claim = true} = {}) {
    return this.storage.transactionSync(() => {
      const held = this.rows('SELECT secret FROM trusted WHERE writer = ?', id)[0];
      if (held) return held.secret === secret;
      if (!claim || this.rows('SELECT 1 AS x FROM trusted LIMIT 1')[0]) return false;
      this.storage.sql.exec('INSERT INTO trusted (writer, secret, at) VALUES (?, ?, ?)', id, secret, this.now().toISOString());
      return true;
    });
  }

  // The vault's rows hold only what shared/store/vault.js sealed with the vault key; this class cannot open them, and they are in no list, page or change.
  async vaultPut(name, sealed) {
    this.storage.sql.exec('INSERT INTO vault (name, data, at) VALUES (?, ?, ?) ON CONFLICT (name) DO UPDATE SET data = excluded.data, at = excluded.at', name, sealed, this.now().toISOString());
  }
  async vaultSealed(name) { const row = this.rows('SELECT data FROM vault WHERE name = ?', name)[0]; return row ? new Uint8Array(row.data) : null; }
  async vaultNames() { return this.rows('SELECT name, at AS since FROM vault ORDER BY name').map(r => ({name: r.name, since: r.since})); }
  /** Forgets one secret, or all of them when no name is given. */
  async vaultDrop(name) { this.storage.sql.exec(`DELETE FROM vault${name ? ' WHERE name = ?' : ''}`, ...(name ? [name] : [])); }

  /** Empties the whole database. The key is destroyed first by the caller (spec "Keys"), or older copies would still open. */
  async destroy() { await this.storage.deleteAll(); }
}
