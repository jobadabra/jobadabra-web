// Where the What's new page gets its versions (owner, 18 Oct 2026: it publishes itself for every beta and stable). CI (changelog-publish.yml → jobs/changelog-publish.mjs) drafts each new version with the AI and sends it
// (PUT /changelog/data, Bearer SELFHEAL_PUBLISH_KEY); the site checks it AGAIN with the same rules (admin/changelog.js) and keeps one row per version (changelog_entries). GET /changelog/data (same key) says what is stored,
// so CI drafts a version once. GET /changelog.json (public, cached 5 minutes) is what the page reads; with no row yet it falls back to public/changelog-seed.json. No commit, no PR. Guard: test/unit/admin/changelog/changelog-store.test.js.
import {equal} from '../shared/guard.js';
import {CHANNELS, newestFirst, problems} from './changelog.js';
import {remove} from './changelog-remove.js';
import {shown, stored} from './changelog-page.js';
import {dataFrom, draft, windowOf} from './release-mail.js';
import {readSummaries, storeSummary, summaryBy} from './release-summary-store.js';
import {summaryProblems} from '../shared/release-summary.js';

const authorized = (request, env) => Boolean(env.SELFHEAL_PUBLISH_KEY && equal((request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, ''), env.SELFHEAL_PUBLISH_KEY));
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json', ...headers}});

// POST (same body as PUT): stores nothing; -> {windows: {version: {since, sections}}}, the notes each stable release of this publish would be told from, so the job groups exactly what the site will mail.
// PUT also takes summaries: {version: summary} (shared/release-summary.js), checked against that window and stored before the mail is drafted. GET's summaryFor: the latest stable if it has none yet.
// PUT {entries: [{version, date, channel, groups}], hidden: [{version, date, channel}], channels: {version: channel}}
//   entries: a drafted version (checked, stored once: a stored body is never replaced); hidden: a version with nothing to say; channels: a stored version became stable (beta -> stable only).
//   plain: true on an entry = written without the AI (it could not draft, 24 Oct 2026); redraft: [entry] replaces the body of a stored PLAIN version with the AI's, once (plain -> 0); a body that is not plain is never replaced.
// DELETE {version, line}: one wrong line leaves a stored beta, by hand (changelog-remove.js).
// GET: {have: {version: channel}} for every stored version, hidden ones too; plain: [versions] still waiting for the AI's words.
export async function ingest(request, env) {
  if (!authorized(request, env)) return new Response('Not found', {status: 404});
  if (request.method === 'GET') {
    const {results = []} = await env.STATS.prepare('SELECT version, channel, plain FROM changelog_entries').all();
    return json({have: Object.fromEntries(results.map(row => [row.version, row.channel])), plain: results.filter(row => row.plain).map(row => row.version), summaryFor: await unsummarised(env)});
  }
  if (request.method === 'DELETE') return remove(request, env);
  if (!['PUT', 'POST'].includes(request.method)) return new Response('Not found', {status: 404});
  const text = await request.text();
  if (text.length > 200000) return new Response('Too large', {status: 413});
  let data;
  try { data = JSON.parse(text); } catch { return new Response('Not JSON', {status: 400}); }
  const entries = Array.isArray(data?.entries) ? data.entries : [], hidden = Array.isArray(data?.hidden) ? data.hidden : [];
  if (entries.length > 50 || hidden.length > 50) return new Response('Unexpected shape', {status: 400});
  const redraft = Array.isArray(data?.redraft) ? data.redraft : [];
  if (redraft.length > 50) return new Response('Unexpected shape', {status: 400});
  const bad = [...entries, ...redraft].map(entry => ({version: entry?.version, problems: problems(entry)})).filter(item => item.problems.length);
  if (bad.length) return json({ok: false, rejected: bad}, 422);
  if (request.method === 'POST') return json({windows: await windows(env, entries, hidden, data?.channels, data?.versions)});
  // Why (23 Dec 2026): a bare 500 told the run by hand nothing. It gets a fixed word; the database's own text stays in this log (the run logs are public).
  try { return await publish(env, data, entries, hidden, redraft); } catch (error) { console.error(`changelog publish: ${error.message}`); return json({ok: false, error: 'database'}, 500); }
}

async function publish(env, data, entries, hidden, redraft) {
  const at = new Date().toISOString();
  const write = env.STATS.prepare('INSERT INTO changelog_entries (version, date, channel, hidden, body, at, plain) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(version) DO NOTHING');
  const promote = env.STATS.prepare(`UPDATE changelog_entries SET channel = 'stable' WHERE version = ? AND channel = 'beta'`);
  const note = item => /^\d+\.\d+\.\d+$/.test(item?.version || '') && /^\d{4}-\d{2}-\d{2}$/.test(item?.date || '') && CHANNELS.includes(item?.channel);
  const rewrite = env.STATS.prepare('UPDATE changelog_entries SET body = ?, plain = 0, at = ? WHERE version = ? AND plain = 1 AND hidden = 0');
  const writes = [...entries.map(entry => write.bind(entry.version, entry.date, entry.channel, 0, JSON.stringify(entry.groups), at, entry.plain ? 1 : 0)),
    ...redraft.map(entry => rewrite.bind(JSON.stringify(entry.groups), at, entry.version)),
    ...hidden.filter(note).map(item => write.bind(item.version, item.date, item.channel, 1, '[]', at, 0)),
    ...Object.entries(data?.channels || {}).filter(([version, channel]) => /^\d+\.\d+\.\d+$/.test(version) && channel === 'stable').map(([version]) => promote.bind(version))];
  if (writes.length) await env.STATS.batch(writes);   // D1 refuses an empty list: a lone summary writes no entry
  // Why (5 Nov 2026, owner): every stable release drafts changes since the previous stable, even when the final build has no notes of its own.
  const stable = [...entries.filter(entry => entry.channel === 'stable').map(entry => entry.version), ...hidden.filter(note).filter(entry => entry.channel === 'stable').map(entry => entry.version), ...Object.entries(data?.channels || {}).filter(([, channel]) => channel === 'stable').map(([version]) => version)];
  const summaries = await keepSummaries(env, data?.summaries);
  for (const version of new Set(stable)) await draft(env, version).catch(error => console.error(`release mail draft ${version}: ${error.message}`));
  return json({ok: true, stored: entries.length, hidden: hidden.length, summaries});
}

const rowsNow = async env => (await env.STATS.prepare('SELECT version, date, channel, hidden, body FROM changelog_entries').all()).results || [];
const noted = (rows, version) => { const window = windowOf(rows, version), data = window && dataFrom(window); return data && {since: window.previousStable, sections: data.sections}; };

// What each stable release of a publish would be told from, as if the publish were stored: its new entries, its promotions, and any version asked for by name.
async function windows(env, entries, hidden, channels = {}, versions = []) {
  const rows = new Map((await rowsNow(env)).map(row => [row.version, row]));
  for (const entry of entries) if (!rows.has(entry?.version)) rows.set(entry.version, {version: entry.version, date: entry.date, channel: entry.channel, hidden: 0, body: JSON.stringify(entry.groups || [])});
  for (const item of hidden) if (!rows.has(item?.version)) rows.set(item.version, {version: item.version, date: item.date, channel: item.channel, hidden: 1, body: '[]'});
  for (const [version, channel] of Object.entries(channels || {})) if (rows.has(version) && channel === 'stable') rows.set(version, {...rows.get(version), channel});
  const wanted = [...entries, ...hidden].filter(item => item?.channel === 'stable').map(item => item.version)
    .concat(Object.keys(channels || {}).filter(version => channels[version] === 'stable'), Array.isArray(versions) ? versions.slice(0, 5) : []);
  return Object.fromEntries([...new Set(wanted)].map(version => [version, noted([...rows.values()], version)]).filter(([, window]) => window));
}

// A summary that does not match its release's notes is dropped with a line in the log: the draft then groups by code.
async function keepSummaries(env, summaries = {}) {
  const rows = await rowsNow(env), answer = {stored: [], refused: {}};
  for (const [version, summary] of Object.entries(summaries || {}).slice(0, 5)) {
    const window = noted(rows, version), wrong = window ? summaryProblems(summary, window.sections) : ['not a stable release'];
    if (wrong.length) { answer.refused[version] = wrong.slice(0, 3); console.error(`release summary ${version} refused: ${answer.refused[version].join('; ')}`); }
    else if (await storeSummary(env, version, summary, true)) answer.stored.push(version);
    else answer.refused[version] = ['already stored: the AI\'s or an approved text is there'];
  }
  return answer;
}

async function unsummarised(env) {
  const stable = newestFirst((await rowsNow(env)).filter(row => row.channel === 'stable' && /^\d+\.\d+\.\d+$/.test(row.version)))[0];
  if (!stable) return [];
  const by = await summaryBy(env, stable.version);
  if (by) return by === 'code' ? [stable.version] : [];   // the AI's words replace code's on the page; the mail keeps what it was sent with
  // Mailed before summaries existed: nothing is written over what people were told, unless someone sends a summary for it.
  const mailed = await env.STATS.prepare("SELECT 1 FROM release_mail WHERE version = ? AND status != 'draft'").bind(stable.version).first().catch(() => null);
  return mailed ? [] : [stable.version];
}

// GET /changelog.json: the shown versions, newest first (the page's one read). `top` and `counts` are the version page's own: for a stable, every change since the stable before it.
// Why (owner, 14 Dec 2026, "on the website it's very minimal/basic"): 0.9.55 showed its own 2 notes while its mail, with the betas before it, told 22. `groups` stays the version's own notes.
export async function list(request, env) {
  let entries = [];
  try {
    const all = await stored(env);
    const summaries = await readSummaries(env);
    entries = all.rows.flatMap(row => {
      const entry = shown(all, row.version);
      if (!entry) return [];
      const counts = {};
      for (const section of entry.sections) counts[section.kind] = (counts[section.kind] || 0) + 1;
      const summary = summaries.get(row.version);
      return [{version: row.version, date: row.date, channel: row.channel, groups: JSON.parse(row.body), counts, ...(summary && {summary}),
        top: entry.top.map(section => ({kind: section.kind, emoji: section.emoji, lead: section.title, text: section.text.replace(/\*([^*]+)\*/g, '$1')}))}];
    });
  } catch (error) { console.error(`changelog list: ${error.message}`); }
  if (!entries.length) return env.ASSETS.fetch(new Request(new URL('/changelog-seed.json', request.url), request));   // not public/changelog.json: a static file with the route's name would be served before this code runs
  return json(newestFirst(entries), 200, {'Cache-Control': 'public, max-age=300', 'X-Robots-Tag': 'noindex'});   // Why (12 Nov 2026, Search Console): a data file Google crawled and judged "Crawled - currently not indexed"; the header says that on purpose. The seed fallback gets it from public/_headers
}
