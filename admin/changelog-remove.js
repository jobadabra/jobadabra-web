// Takes ONE wrong line out of a stored beta's What's new text (DELETE /changelog/data, by hand through jobs/changelog-remove-line.mjs). It can add or change no word, keeps the old text in changelog_removed, and drafts no mail.
// Why (23 Dec 2026): 0.9.100 told of a feature that is switched off for everyone, and a stored text is never replaced (changelog-store.js). A stable is refused: its mail and summary were written from its text.
// Guard: test/unit/admin/changelog/changelog-remove.test.js.
const json = (body, status = 200) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json'}});
const refused = (error, status = 409) => json({ok: false, error}, status);

/** The groups without the one line that has exactly this lead, or a fixed word that says why not. A kind left with no line goes too. Pure. */
export function without(groups, line) {
  const there = groups.flatMap(group => group.items).filter(item => item.lead === line).length;
  if (there !== 1) return there ? 'line_twice' : 'no_such_line';
  const left = groups.map(group => ({...group, items: group.items.filter(item => item.lead !== line)})).filter(group => group.items.length);
  return left.length ? left : 'last_line';
}

/** {version, line} -> {version, left: how many lines stay}. The caller (changelog-store.js ingest) has checked the key. */
export async function remove(request, env) {
  const {version, line} = await request.json().catch(() => ({})) || {};
  if (typeof version !== 'string' || typeof line !== 'string' || !line) return refused('bad_request', 400);
  try {
    const row = await env.STATS.prepare('SELECT channel, body FROM changelog_entries WHERE version = ? AND hidden = 0').bind(version).first();
    if (!row) return refused('no_such_version', 404);
    if (row.channel !== 'beta') return refused('not_a_beta');
    const left = without(JSON.parse(row.body), line);
    if (typeof left === 'string') return refused(left);
    // Both or neither, and only over the text that was read: the copy is written from the row itself, so a text that changed in between leaves no copy and no change.
    await env.STATS.batch([
      env.STATS.prepare("INSERT INTO changelog_removed (version, lead, body, at) SELECT version, ?, body, ? FROM changelog_entries WHERE version = ? AND body = ? AND channel = 'beta'").bind(line, new Date().toISOString(), version, row.body),
      env.STATS.prepare("UPDATE changelog_entries SET body = ? WHERE version = ? AND body = ? AND channel = 'beta'").bind(JSON.stringify(left), version, row.body)]);
    const now = await env.STATS.prepare('SELECT body FROM changelog_entries WHERE version = ?').bind(version).first();
    if (now?.body !== JSON.stringify(left)) return refused('changed_meanwhile');
    return json({version, left: left.flatMap(group => group.items).length});
  } catch (error) { console.error(`changelog remove: ${error.message}`); return refused('database', 500); }   // the run logs are public: a fixed word only
}
