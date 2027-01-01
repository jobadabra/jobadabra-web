// The server's record of the person's yes to the server store (spec "Consent record"). Owner, 31 Dec 2026 (relayed): one yes, to the store; answers to private form questions are never stored.
// Invariants: no current yes = nothing of that kind is kept or done; it is read from and written to RECORDS (the EU database) only, and a database that cannot answer, or is not bound, counts as no; 'sending' stands only on a yes to 'store';
// a yes is to one version of the words, and version 0 means no screen shows the words yet, so nobody can say yes. Rows are never deleted or rewritten, only stamped as taken back.
// Guard: test/unit/shared/store/consent.test.js.
export const KINDS = ['store', 'sending'];
/** The version of the words the app shows, by kind. 0: no screen shows them yet, so nobody can say yes. 'store' becomes 2 (1 was the words before the Profile was stored as written; never shown) in the same change as
 *  the screen that shows exactly the new words. 'sending' has no words yet. Raise one when what is kept or done changes, and everyone is asked again. */
export const VERSIONS = {store: 0, sending: 0};

const known = kind => { if (!KINDS.includes(kind)) throw new Error(`no such consent: ${KINDS.join(', ')}`); return kind; };
const latest = (env, account, kind) => env.RECORDS.prepare('SELECT version, agreed_at, withdrawn_at FROM store_consents WHERE account = ? AND kind = ? ORDER BY id DESC LIMIT 1').bind(account, kind).first();

/** True when the account agreed to the current words of this kind and has not taken it back. A database failure never throws; an unknown kind does. */
export async function agreed(env, account, kind, versions = VERSIONS) {
  for (const one of known(kind) === 'sending' ? ['store', 'sending'] : [kind]) {
    const row = await Promise.resolve().then(() => latest(env, account, one)).catch(() => null);
    if (!row || row.withdrawn_at || !versions[one] || row.version !== versions[one]) return false;
  }
  return true;
}

/** The yes to the store in one read: 'yes' now, 'past' (given once: taken back, or to other words) or 'never'. Throws when the database cannot answer, for a caller where that is "later" and not "no". */
export async function storeYes(env, account, versions = VERSIONS) {
  const row = await latest(env, account, 'store');
  if (!row) return 'never';
  return !row.withdrawn_at && versions.store && row.version === versions.store ? 'yes' : 'past';
}

/** For showing the answer and for taking it back: when the standing yes was given ('' for none), and whether there was ever one. Throws when the database cannot answer. */
export async function answered(env, account, kind) {
  const row = await latest(env, account, known(kind));
  return {since: row && !row.withdrawn_at ? row.agreed_at : '', ever: !!row};
}

/** Records a yes to the words of `version`. -> {ok} | {ok: false, error: 'no words' | 'other words' | 'store first', version}. */
export async function agree(env, {account, install, kind, version}, now = new Date(), versions = VERSIONS) {
  const current = versions[known(kind)];
  if (!account || !install) throw new Error('a yes belongs to an account and a computer');
  if (!current) return {ok: false, error: 'no words', version: 0};
  if (version !== current) return {ok: false, error: 'other words', version: current};
  if (kind === 'sending' && !(await agreed(env, account, 'store', versions))) return {ok: false, error: 'store first', version: current};
  // A yes that already stands is not written again, so asking over and over adds no rows.
  const standing = await latest(env, account, kind);
  if (standing && !standing.withdrawn_at && standing.version === current) return {ok: true};
  await env.RECORDS.prepare('INSERT INTO store_consents (account, kind, version, install, agreed_at) VALUES (?, ?, ?, ?, ?)').bind(account, kind, current, install, now.toISOString()).run();
  return {ok: true};
}

/** Takes a yes back; taking back 'store' takes back everything. Throws when it could not be recorded, so the caller never says it was. */
export async function withdraw(env, account, kind, now = new Date()) {
  const kinds = known(kind) === 'store' ? KINDS : [kind];
  for (const one of kinds) await env.RECORDS.prepare('UPDATE store_consents SET withdrawn_at = ? WHERE account = ? AND kind = ? AND withdrawn_at IS NULL').bind(now.toISOString(), account, one).run();
}
