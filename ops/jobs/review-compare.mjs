#!/usr/bin/env node
// Compares the code reviewers (Gitar, Codex, Claude) from what ops/jobs/review-compare-fetch.mjs read: who caught the real bugs, who wrote noise, who was asleep. Rules only, no AI.
//   node ops/jobs/review-compare.mjs --raw <dir>[,<dir>] [--from YYYY-MM-DD --to YYYY-MM-DD] [--cards days.json] [--sample 51 --sample-out <file>] [--out report.json]
// --cards writes the body review-compare.yml PUTs to /agent-coding/data (kind "reviews", one card per day a pull request was opened; admin/review-counts.js keeps only counts and links).
// The report holds counts and PR links, never a finding's text; the sample (for checking the rules by hand) holds texts and stays in a private folder.
import {readdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const TOOLS = ['gitar', 'codex', 'claude'];
const LOGIN = {'gitar-bot': 'gitar', 'chatgpt-codex-connector': 'codex', 'jobadabra-review': 'claude'};
const toolOf = item => LOGIN[item?.author?.login] || '';

// The three scales, side by side: Codex P0/P1, P2, P3; Claude high, medium, low; Gitar's mark before the category (🚨, ⚠️, 💡).
export function severityOf(tool, body) {
  if (tool === 'codex') { const p = /!\[P(\d)/.exec(body)?.[1]; return p === undefined ? 'low' : p <= 1 ? 'high' : p === '2' ? 'medium' : 'low'; }
  if (tool === 'claude') return /\*\*(high|medium|low)\*\*/i.exec(body)?.[1]?.toLowerCase() || 'low';
  const mark = /<summary>\s*(\S+)\s*<b>/.exec(body)?.[1] || '';
  return mark.startsWith('🚨') || mark.startsWith('⛔') ? 'high' : mark.startsWith('⚠') ? 'medium' : 'low';
}
const categoryOf = body => /<b>([A-Za-z ]+):<\/b>/.exec(body)?.[1] || '';
export const titleOf = (tool, body) => (tool === 'gitar' ? /<\/b>\s*([^\n]+?)<\/summary>/.exec(body)?.[1]?.replace(/<[^>]+>/g, '')
  : tool === 'codex' ? /<\/sub><\/sub>\s*([^*\n]+)\*\*/.exec(body)?.[1] : /\*\*(?:high|medium|low)\*\*:\s*([^\n]+)/i.exec(body)?.[1]) || body.split('\n')[0].slice(0, 100);

const REJECTED = /^\W*(kept|keeping|left as (is|it)|not (a|so|changed|changing)|no change|nothing changed|this (cannot|can't|does not|is not)|by design|intentional|deliberate|won'?t|as (designed|intended)|correction|disagree|false positive)|on purpose|does not apply|not applicable|\bis deliberate\b/i;
const DEFERRED = /left (it )?for (later|now)|\bparked\b|\bfiled as\b|\bJOB-\d+|later PR|follow-?up PR/i;
const FIXED = /^\W*((right|true|agreed|yes|good catch|valid|correct)\W+)?(now\b|fixed|changed|done|addressed|removed|added|moved|settled)|\b(fixed|changed|addressed) (in|by) (#\d+|`?[0-9a-f]{7,})|\bright[:,.] (now|fixed)/i;
// The commit our reply names for a fix: two notes fixed by different commits were two problems, not one said twice.
const fixedIn = thread => thread.comments.nodes.slice(1).filter(reply => !toolOf(reply)).map(reply => /\bfixed[^.\n]{0,40}?\b([0-9a-f]{7,40})\b/i.exec(reply.body)?.[1]).filter(Boolean).at(-1)?.slice(0, 7) || '';
/** What became of a note: 'fixed' | 'rejected' | 'unknown', by our reply first, else whether a later commit changed its lines. */
export function outcomeOf(thread) {
  const replies = thread.comments.nodes.slice(1).filter(reply => !toolOf(reply)).map(reply => reply.body.trim());
  for (const text of [...replies].reverse()) {   // the last word wins
    if (DEFERRED.test(text)) return {state: 'unknown', by: 'deferred'};
    if (FIXED.test(text)) return {state: 'fixed', by: 'reply'};
    if (REJECTED.test(text)) return {state: 'rejected', by: 'reply'};
  }
  if (thread.isOutdated) return {state: 'fixed', by: 'lines changed'};
  return {state: 'unknown', by: replies.length ? 'reply not understood' : 'no reply'};
}

const SMALL_REPLY = /\b(the )?(comments?|header)( now)? (says?|fixed|updated)|now says? that nothing/i;
const SMALL_TITLE = /\b(header says|comment|docstring|wording|typo|naming|rename|spelling|readme|doc\b|docs\b|message text)/i;
const TEST_OR_DOC = /(^|\/)(tests?|docs)\/|\.test\.|\.md$/;
/** A fixed note is a small improvement (style, wording, tests, comments) rather than a bug when its category, priority, file or title says so. */
export const isSmall = note => /quality|style|perf|test/i.test(note.category) || TEST_OR_DOC.test(note.path) || SMALL_TITLE.test(note.title) || note.thread?.comments.nodes.slice(1).some(reply => !toolOf(reply) && SMALL_REPLY.test(reply.body)) || (note.tool === 'codex' && note.priority === '3');

const words = text => new Set(text.toLowerCase().match(/[a-z_]{4,}/g) || []);
/** Two notes say the same thing: same file, lines within 10, titles sharing enough words. */
export function same(a, b) {
  if (a.path !== b.path || Math.abs(a.line - b.line) > 10) return false;
  const [x, y] = [words(a.title), words(b.title)], shared = [...x].filter(word => y.has(word)).length;
  return shared >= 2 && shared / Math.min(x.size, y.size) >= 0.25;
}

// A comment saying a tool did not review because of a limit.
export function stopOf(comment) {
  const who = comment.author?.login, body = comment.body || '';
  if (who === 'gitar-bot' && /review limit reached/i.test(body)) return 'gitar';
  if (who === 'chatgpt-codex-connector' && /usage limits/i.test(body.slice(0, 200))) return 'codex';
  if (who === 'github-actions' && /^Claude review (skipped[^\n]*limit is reached|cap reached)/.test(body)) return 'claude';
  return '';
}
// One pull request -> its pushed versions (heads), who reviewed each and when, and the notes.
export function readPr(repo, pr) {
  const heads = new Map();
  const head = (oid, at = '') => { if (!heads.has(oid)) heads.set(oid, {oid, at, done: {}}); return heads.get(oid); };
  for (const {commit} of pr.commits.nodes) {
    if (!commit.first.nodes[0]) continue;   // not a push of its own: no run started on it
    const run = commit.gitar.nodes[0]?.checkRuns.nodes[0], item = head(commit.oid, commit.first.nodes[0].createdAt);
    if (run?.completedAt && run.conclusion !== 'CANCELLED' && run.conclusion !== 'SKIPPED') item.done.gitar = run.completedAt;
  }
  const reviewed = (tool, oid, at) => { const item = head(oid); if (!item.done[tool] || at < item.done[tool]) item.done[tool] = at; };
  for (const review of pr.reviews.nodes) if (['codex', 'claude'].includes(toolOf(review)) && review.commit) reviewed(toolOf(review), review.commit.oid, review.submittedAt);
  for (const comment of pr.comments.nodes) {
    const short = toolOf(comment) === 'codex' && /Reviewed commit:\*\* `([0-9a-f]{7,})`/.exec(comment.body)?.[1];
    const full = short && [...heads.keys()].find(oid => oid.startsWith(short));
    if (full) reviewed('codex', full, comment.createdAt);
  }
  const url = `https://github.com/${repo}/pull/${pr.number}`;
  const stops = pr.comments.nodes.flatMap(comment => { const tool = stopOf(comment); return tool ? [{tool, at: comment.createdAt}] : []; });
  const notes = pr.reviewThreads.nodes.filter(thread => toolOf(thread.comments.nodes[0])).map(thread => {
    const first = thread.comments.nodes[0], tool = toolOf(first), title = titleOf(tool, first.body).trim();
    return {tool, repo, pr: pr.number, url, path: thread.path, line: thread.originalLine ?? thread.line ?? 0, at: first.createdAt, head: first.originalCommit?.oid || '',
      severity: severityOf(tool, first.body), priority: /!\[P(\d)/.exec(first.body)?.[1] || '', category: categoryOf(first.body), title, link: first.url || url, outcome: outcomeOf(thread), thread};
  }).sort((a, b) => a.at.localeCompare(b.at));
  // Notes that say the same become one finding; the first to say it keeps it, every later one is a repeat.
  const findings = [];
  for (const note of notes) {
    const own = fixedIn(note.thread);
    const finding = findings.find(other => other.notes.some(earlier => same(earlier, note) && !(own && fixedIn(earlier.thread) && own !== fixedIn(earlier.thread))));
    if (finding) { finding.notes.push(note); note.repeat = true; } else findings.push({notes: [note], first: note});
  }
  // Only a tool saying its own note again is noise; saying what another tool said about a real bug is a catch too (the owner's side, 1 Jan 2027: "my definition was unfair").
  const alone = note => (note.outcome.state === 'rejected' ? 'noise' : note.outcome.state === 'unknown' ? 'unknown' : isSmall(note) ? 'small' : 'bug');
  for (const finding of findings) {
    const real = finding.notes.some(note => note.outcome.state === 'fixed' && !isSmall(note));
    finding.notes.forEach((note, at) => {
      const earlier = finding.notes.slice(0, at);
      note.group = !at ? alone(note) : earlier.some(other => other.tool === note.tool) ? 'noise' : real ? 'also' : alone(note);
    });
  }
  for (const finding of findings) {
    finding.tools = new Set(finding.notes.map(note => note.tool));
    finding.real = finding.notes.some(note => note.outcome.state === 'fixed' && !isSmall(note));
    finding.major = finding.notes.some(note => note.severity !== 'low');
    for (const note of finding.notes) if (note.head) head(note.head).done[note.tool] ||= note.at;   // a note is proof the tool read that version
  }
  return {repo, number: pr.number, day: (pr.createdAt || '').slice(0, 10), url, heads: [...heads.values()], notes, findings, stops};
}

const share = (part, whole) => ({n: part, of: whole});
const median = list => { const sorted = [...list].sort((a, b) => a - b); return sorted.length ? Math.round(sorted[Math.floor((sorted.length - 1) / 2)] * 10) / 10 : null; };
const combos = TOOLS.flatMap((a, i) => [[a], ...TOOLS.slice(i + 1).map(b => [a, b])]).concat([TOOLS]);

/**
 * The numbers over the versions `keep(head)` picks. A finding counts where the version it was first said on is kept.
 * -> {heads, prs, tools: {name: {...}}, combos: [{tools, caught, noisePerPr}], real}
 */
export function measure(prs, keep) {
  const kept = prs.map(pr => ({...pr, keys: new Set(pr.heads.filter(keep).map(head => head.oid))})).filter(pr => pr.keys.size);
  const heads = kept.flatMap(pr => pr.heads.filter(head => pr.keys.has(head.oid)));
  const findings = kept.flatMap(pr => pr.findings.filter(finding => pr.keys.has(finding.first.head)));
  const notes = kept.flatMap(pr => pr.notes.filter(note => pr.keys.has(note.head)));
  const real = findings.filter(finding => finding.real), major = real.filter(finding => finding.major);
  const tools = Object.fromEntries(TOOLS.map(tool => {
    const own = notes.filter(note => note.tool === tool), reviewed = heads.filter(head => head.done[tool]);
    const seen = new Set(reviewed.map(head => head.oid));
    const onIts = real.filter(finding => seen.has(finding.first.head) || finding.tools.has(tool));
    const reviewedPrs = kept.filter(pr => pr.heads.some(head => pr.keys.has(head.oid) && head.done[tool])).length;
    const count = group => own.filter(note => note.group === group).length;
    const waits = reviewed.filter(head => head.at).map(head => (Date.parse(head.done[tool]) - Date.parse(head.at)) / 60000).filter(minutes => minutes >= 0);
    return [tool, {notes: own.length, bySeverity: Object.fromEntries(['high', 'medium', 'low'].map(s => [s, own.filter(note => note.severity === s).length])),
      groups: {bug: count('bug'), also: count('also'), small: count('small'), noise: count('noise'), unknown: count('unknown')},
      efficacy: share(onIts.filter(f => f.tools.has(tool)).length, onIts.length),
      efficacyMajor: share(onIts.filter(f => f.major && f.tools.has(tool)).length, onIts.filter(f => f.major).length),
      efficiency: share(count('bug') + count('also'), own.length), noisiness: share(count('noise'), own.length), noisePerPr: reviewedPrs ? Math.round(count('noise') / reviewedPrs * 100) / 100 : null,
      only: real.filter(f => f.tools.size === 1 && f.tools.has(tool)).length, first: real.filter(f => f.tools.size > 1 && f.first.tool === tool).length,
      missed: major.filter(f => seen.has(f.first.head) && !f.tools.has(tool)).length,
      reviewed: share(reviewed.length, heads.length), reviewedPrs, minutes: median(waits)}];
  }));
  const table = combos.map(set => {
    const noise = notes.filter(note => set.includes(note.tool) && note.group === 'noise').length;
    return {tools: set, noise, caught: share(real.filter(f => set.some(tool => f.tools.has(tool))).length, real.length),
      caughtMajor: share(major.filter(f => set.some(tool => f.tools.has(tool))).length, major.length), noisePerPr: kept.length ? Math.round(noise / kept.length * 100) / 100 : null};
  });
  return {heads: heads.length, prs: kept.length, real: real.length, notes: notes.length, tools, combos: table};
}

export function report(prs) {
  const all = () => true, shared = head => TOOLS.every(tool => head.done[tool]);
  // Where every tool saw the whole change: a head that was each one's first review of its pull request (Claude later reads only what changed since its approval).
  const firsts = new Set(prs.flatMap(pr => { const first = TOOLS.map(tool => pr.heads.filter(head => head.done[tool]).sort((a, b) => a.done[tool].localeCompare(b.done[tool]))[0]);
    return first[0] && first.every(head => head === first[0]) ? [first[0]] : []; }));
  const days = {};
  for (const pr of prs) for (const head of pr.heads) if (head.at) {
    const day = days[head.at.slice(0, 10)] ||= {pushes: 0, gitar: 0, codex: 0, claude: 0};
    day.pushes++; for (const tool of TOOLS) if (head.done[tool]) day[tool]++;
  }
  const sharedDays = [...new Set(prs.flatMap(pr => pr.heads.filter(head => shared(head) && head.at).map(head => head.at.slice(0, 10))))].sort();
  const pair = (a, b) => measure(prs, head => head.done[a] && head.done[b]);
  return {shared: measure(prs, shared), firsts: measure(prs, head => firsts.has(head)), sharedDays, everything: measure(prs, all), pairs: {'codex+claude': pair('codex', 'claude'), 'gitar+claude': pair('gitar', 'claude')}, days,
    repos: Object.fromEntries([...new Set(prs.map(pr => pr.repo))].map(repo => [repo, measure(prs.filter(pr => pr.repo === repo), all)]))};
}

const LINKS = 3;
const rank = note => ({high: 0, medium: 1, low: 2})[note.severity];
/** One card per day a pull request was opened: counts that add up over days, and a few links for the owner to judge. */
export function cards(prs) {
  const days = Map.groupBy(prs.filter(pr => pr.day), pr => pr.day);
  return [...days].sort(([a], [b]) => a.localeCompare(b)).map(([day, list]) => {
    const {shared, firsts, everything, pairs, days: pushDays} = report(list), notes = list.flatMap(pr => pr.notes);
    const last = {}, best = {}, noisy = {};
    for (const tool of TOOLS) {
      last[tool] = list.flatMap(pr => pr.heads.map(head => head.done[tool] || '')).sort().at(-1) || '';
      best[tool] = list.flatMap(pr => pr.findings.filter(finding => finding.real && finding.major && finding.tools.has(tool)).map(finding => ({finding, note: finding.notes.find(note => note.tool === tool)})))
        .sort((a, b) => a.finding.tools.size - b.finding.tools.size || rank(a.note) - rank(b.note)).slice(0, LINKS).map(item => item.note.link);
      noisy[tool] = notes.filter(note => note.tool === tool && note.group === 'noise').sort((a, b) => (a.outcome.state === 'rejected' ? 0 : 1) - (b.outcome.state === 'rejected' ? 0 : 1)).slice(0, LINKS).map(note => note.link);
    }
    const stops = {};
    for (const stop of list.flatMap(pr => pr.stops)) { const at = stops[stop.at.slice(0, 10)] ||= {gitar: 0, codex: 0, claude: 0}; at[stop.tool]++; }
    return {day, stops, shared, firsts, everything, pairs, pushDays, last, best, noisy};
  });
}

export function load(dirs) {
  const prs = new Map();
  for (const dir of dirs) for (const name of readdirSync(dir)) for (const file of readdirSync(path.join(dir, name))) {
    for (const pr of JSON.parse(readFileSync(path.join(dir, name, file), 'utf8')).prs) prs.set(`${name}#${pr.number}`, readPr(`jobadabra/${name}`, pr));
  }
  return [...prs.values()];
}

// An even, repeatable draw from each tool's notes (every k-th after sorting by a hash of the link), for checking the rules by hand.
export function sample(prs, size) {
  const hash = text => [...text].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7);
  return TOOLS.flatMap(tool => {
    const own = prs.flatMap(pr => pr.notes.filter(note => note.tool === tool)).sort((a, b) => hash(a.url + a.path + a.at) - hash(b.url + b.path + b.at));
    return own.slice(0, Math.ceil(size / TOOLS.length));
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = name => { const at = process.argv.indexOf(`--${name}`); return at < 0 ? '' : process.argv[at + 1]; };
  // Only the pull requests opened from --from to --to, both days whole.
  const prs = load(arg('raw').split(',').filter(Boolean)).filter(pr => (!arg('from') || pr.day >= arg('from')) && (!arg('to') || pr.day <= arg('to')));
  if (arg('sample')) writeFileSync(arg('sample-out'), sample(prs, Number(arg('sample'))).map((note, i) => [`## ${i + 1} ${note.tool} ${note.severity} group=${note.group} outcome=${note.outcome.state}/${note.outcome.by} repeat=${!!note.repeat}`,
    `${note.url} ${note.path}:${note.line}`, `TITLE ${note.title}`, note.thread.comments.nodes[0].body.replace(/<details>|<summary>|<[^>]+>|!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\s+/g, ' ').slice(0, 330),
    ...note.thread.comments.nodes.slice(1).map(reply => `  > ${reply.author?.login}: ${reply.body.replace(/\s+/g, ' ').slice(0, 260)}`)].join('\n')).join('\n\n'));
  const result = report(prs);
  if (arg('cards')) writeFileSync(arg('cards'), JSON.stringify({kind: 'reviews', days: cards(prs)}));
  if (arg('out')) writeFileSync(arg('out'), JSON.stringify(result, null, 1));
  else if (!arg('cards')) console.log(JSON.stringify(result.shared, null, 1));
}
