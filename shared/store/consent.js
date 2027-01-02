// The server's record of the person's yes to the server store (spec "Consent record"). Owner, 31 Dec 2026 (relayed): one yes, to the store.
// Answers to private form questions are stored only under words version 4 or later (PRIVATE_VERSION; owner, 1 Jan 2027). Nothing here offers 4 yet (that is jobadabra-web#983), so until then none is taken.
// Invariants: no current yes = nothing of that kind is kept or done; it is read from and written to RECORDS (the EU database) only, and a database that cannot answer, or is not bound, counts as no; 'sending' stands only on a yes to 'store';
// a yes is to one version of the words, and only to the current one. Rows are never deleted or rewritten, only stamped as taken back.
// Guard: test/unit/shared/store/consent.test.js.
export const KINDS = ['store', 'sending'];
/** The version of the words the app shows, by kind. 0: no screen shows them yet, so nobody can say yes. 'store' is 3 (the owner's words of 1 Jan 2027: only what the copy does today; 1 and 2 promised more and no yes
 *  was ever given to them); the app's WORDS_VERSION must be the same (test/unit/shared/store/words-version.test.js). 'sending' has no words yet. Raise one when what is kept or done changes, and everyone is asked again. */
export const VERSIONS = {store: 3, sending: 0};

/** The words that say EVERYTHING goes to our servers, private answers and recorded calls too (the app's WHOLE_WORDS; the owner's words of 1 Jan 2027; the privacy page says the same). A yes to them covers
 *  the copy's words; a yes to the copy's never covers these. The route offers them to the owner's account only. The copy's own number stays, so no yes and no installed app is turned away. */
export const WHOLE = 4;
const covers = (row, kind, versions) => !!row && !row.withdrawn_at && !!versions[kind] && (row.version === versions[kind] || (kind === 'store' && row.version === WHOLE));

const known = kind => { if (!KINDS.includes(kind)) throw new Error(`no such consent: ${KINDS.join(', ')}`); return kind; };
const latest = (env, account, kind) => env.RECORDS.prepare('SELECT version, agreed_at, withdrawn_at FROM store_consents WHERE account = ? AND kind = ? ORDER BY id DESC LIMIT 1').bind(account, kind).first();

/** True when the account agreed to the current words of this kind and has not taken it back. A database failure never throws; an unknown kind does. */
export async function agreed(env, account, kind, versions = VERSIONS) {
  for (const one of known(kind) === 'sending' ? ['store', 'sending'] : [kind]) {
    const row = await Promise.resolve().then(() => latest(env, account, one)).catch(() => null);
    if (!covers(row, one, versions)) return false;
  }
  return true;
}

/** The words from this version on say that answers about health or a criminal record are kept too (approved 1 Jan 2027). */
export const PRIVATE_VERSION = 4;

/** Whether the standing yes covers private answers. A database failure counts as no. */
export async function privateAgreed(env, account) {
  const row = await Promise.resolve().then(() => latest(env, account, 'store')).catch(() => null);
  return !!row && !row.withdrawn_at && row.version >= PRIVATE_VERSION;
}

/** The yes to the store in one read: 'yes' now, 'past' (given once: taken back, or to other words) or 'never'. Throws when the database cannot answer, for a caller where that is "later" and not "no". */
export async function storeYes(env, account, versions = VERSIONS) {
  const row = await latest(env, account, 'store');
  if (!row) return 'never';
  return covers(row, 'store', versions) ? 'yes' : 'past';
}

/** For showing the answer and for taking it back: when the standing yes was given ('' for none), and whether there was ever one. Throws when the database cannot answer. */
export async function answered(env, account, kind) {
  const row = await latest(env, account, known(kind));
  return {since: row && !row.withdrawn_at ? row.agreed_at : '', ever: !!row};
}

/** The version of the words the standing yes was given to; 0 for none. Throws when the database cannot answer. */
export async function agreedVersion(env, account, kind) {
  const row = await latest(env, account, known(kind));
  return row && !row.withdrawn_at ? row.version : 0;
}

/** True when a yes to the store stands that was given after `asked` (askedAt). */
export const agreedSince = async (env, account, asked) => !!asked && (await answered(env, account, 'store')).since > asked.toISOString();

/** Records a yes to the words of `version`. -> {ok} | {ok: false, error: 'no words' | 'other words' | 'store first', version}. */
export async function agree(env, {account, install, kind, version}, now = new Date(), versions = VERSIONS) {
  const current = versions[known(kind)];
  if (!account || !install) throw new Error('a yes belongs to an account and a computer');
  if (!current) return {ok: false, error: 'no words', version: 0};
  if (version !== current && !(kind === 'store' && version === WHOLE)) return {ok: false, error: 'other words', version: current};
  if (kind === 'sending' && !(await agreed(env, account, 'store', versions))) return {ok: false, error: 'store first', version: current};
  // A yes that already stands is not written again, so asking over and over adds no rows.
  const standing = await latest(env, account, kind);
  // A yes to everything is never narrowed by a later one to the copy.
  if (covers(standing, kind, versions) && (standing.version === version || standing.version === WHOLE)) return {ok: true};
  await env.RECORDS.prepare('INSERT INTO store_consents (account, kind, version, install, agreed_at) VALUES (?, ?, ?, ?, ?)').bind(account, kind, version, install, now.toISOString()).run();
  return {ok: true};
}

/**
 * When the person asked for a delete that reaches us only now, from how long ago they pressed (`age`: whole seconds, not a clock time, so a wrong clock cannot matter). The later choice of the person wins:
 * what was agreed to or turned on after that moment is left alone. null = now, which deletes everything: no age sent (older apps), or under a second. An age beyond ten years counts as ten years: a wrong delete
 * cannot be undone, and one that left something alone says so and can be pressed again.
 */
export const askedAt = (age, now = new Date()) => { const seconds = Math.min(Math.floor(age || 0), 10 * 365 * 86400); return seconds > 0 ? new Date(now.getTime() - seconds * 1000) : null; };

/** An age that is there and is not a number of seconds: refused, nothing is deleted. */
export const badAge = age => age !== undefined && age !== null && !(typeof age === 'number' && age >= 0);

/** Takes a yes back; taking back 'store' takes back everything. `asked` (askedAt): a yes given after it stays. Throws when it could not be recorded, so the caller never says it was. */
export async function withdraw(env, account, kind, now = new Date(), asked = null) {
  const kinds = known(kind) === 'store' ? KINDS : [kind];
  for (const one of kinds) {
    await env.RECORDS.prepare('UPDATE store_consents SET withdrawn_at = ? WHERE account = ? AND kind = ? AND withdrawn_at IS NULL AND (? IS NULL OR agreed_at <= ?)')
      .bind(now.toISOString(), account, one, asked?.toISOString() ?? null, asked?.toISOString() ?? null).run();
  }
}
