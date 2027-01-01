// The AI code review counts (ops/jobs/review-compare.mjs): what an uploaded day may hold (counts and links to our own pull requests, never a note's text) and the sum of many days.
export const TOOLS = ['gitar', 'codex', 'claude'];
const PAIRS = ['codex+claude', 'gitar+claude'], GROUPS = ['bug', 'also', 'small', 'noise', 'unknown'], COMBOS = 7;
const count = value => Math.min(1e7, Math.max(0, Math.round(Number(value) || 0)));
const share = value => ({n: count(value?.n), of: count(value?.of)});
const link = value => (typeof value === 'string' && /^https:\/\/github\.com\/jobadabra\/[a-z-]+\/pull\/\d{1,7}(#discussion_r\d{1,15})?$/.test(value) ? value : '');
const links = value => (Array.isArray(value) ? value.map(link).filter(Boolean).slice(0, 3) : []);
const time = value => (typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(value) ? value : '');
const each = (keys, make) => Object.fromEntries(keys.map(key => [key, make(key)]));

const cleanTool = tool => ({notes: count(tool?.notes), groups: each(GROUPS, key => count(tool?.groups?.[key])), efficacy: share(tool?.efficacy), efficacyMajor: share(tool?.efficacyMajor),
  only: count(tool?.only), first: count(tool?.first), missed: count(tool?.missed), reviewed: share(tool?.reviewed), reviewedPrs: count(tool?.reviewedPrs),
  minutes: tool?.minutes === null || tool?.minutes === undefined ? null : Math.min(1e5, Math.max(0, Math.round(Number(tool.minutes) * 10) / 10 || 0))});
const cleanView = view => ({heads: count(view?.heads), prs: count(view?.prs), real: count(view?.real), tools: each(TOOLS, tool => cleanTool(view?.tools?.[tool])),
  combos: (Array.isArray(view?.combos) ? view.combos.slice(0, COMBOS) : []).map(combo => ({tools: (Array.isArray(combo?.tools) ? combo.tools : []).filter(tool => TOOLS.includes(tool)),
    noise: count(combo?.noise), caught: share(combo?.caught), caughtMajor: share(combo?.caughtMajor)}))});

/** One uploaded day -> the same shape with every number clamped and every link checked, or null. */
export function cleanReviews(card) {
  if (!card?.shared || !card?.everything) return null;
  const pushDays = Object.entries(card.pushDays || {}).filter(([day]) => /^\d{4}-\d\d-\d\d$/.test(day)).slice(0, 90)
    .map(([day, n]) => [day, {pushes: count(n?.pushes), ...each(TOOLS, tool => count(n?.[tool]))}]);
  const stops = Object.entries(card.stops || {}).filter(([day]) => /^\d{4}-\d\d-\d\d$/.test(day)).slice(0, 90).map(([day, n]) => [day, each(TOOLS, tool => count(n?.[tool]))]);
  return {stops: Object.fromEntries(stops), firsts: cleanView(card.firsts), shared: cleanView(card.shared), everything: cleanView(card.everything), pairs: each(PAIRS, pair => cleanView(card.pairs?.[pair])), pushDays: Object.fromEntries(pushDays),
    last: each(TOOLS, tool => time(card.last?.[tool])), best: each(TOOLS, tool => links(card.best?.[tool])), noisy: each(TOOLS, tool => links(card.noisy?.[tool]))};
}

const add = (a, b) => ({n: a.n + b.n, of: a.of + b.of});
const median = list => { const all = list.sort((a, b) => a[0] - b[0]), half = all.reduce((n, [, weight]) => n + weight, 0) / 2; let seen = 0;
  for (const [value, weight] of all) if ((seen += weight) >= half) return value; return null; };
function sumViews(views) {
  const tools = each(TOOLS, name => {
    const list = views.map(view => view.tools[name]), total = key => list.reduce((n, tool) => n + tool[key], 0), shares = key => list.reduce((sum, tool) => add(sum, tool[key]), {n: 0, of: 0});
    return {notes: total('notes'), groups: each(GROUPS, key => list.reduce((n, tool) => n + tool.groups[key], 0)), efficacy: shares('efficacy'), efficacyMajor: shares('efficacyMajor'), only: total('only'),
      first: total('first'), missed: total('missed'), reviewed: shares('reviewed'), reviewedPrs: total('reviewedPrs'), minutes: median(list.filter(tool => tool.minutes !== null).map(tool => [tool.minutes, tool.reviewed.n]))};
  });
  const combos = [];
  for (const view of views) for (const combo of view.combos) {
    const key = combo.tools.join('+'), at = combos.find(item => item.tools.join('+') === key);
    if (at) { at.noise += combo.noise; at.caught = add(at.caught, combo.caught); at.caughtMajor = add(at.caughtMajor, combo.caughtMajor); } else combos.push({...combo});
  }
  const total = key => views.reduce((n, view) => n + view[key], 0);
  return {heads: total('heads'), prs: total('prs'), real: total('real'), tools, combos};
}

/** Many days (cleaned cards, each with its day) -> one card of totals; the links are the newest days' ones. */
export function sumDays(days) {
  const newest = [...days].sort((a, b) => b.day.localeCompare(a.day));
  const pushDays = {};
  for (const card of days) for (const [day, n] of Object.entries(card.pushDays)) { const at = pushDays[day] ||= {pushes: 0, ...each(TOOLS, () => 0)}; for (const key of Object.keys(at)) at[key] += n[key]; }
  const stops = {};
  for (const card of days) for (const [day, n] of Object.entries(card.stops)) { const at = stops[day] ||= each(TOOLS, () => 0); for (const tool of TOOLS) at[tool] += n[tool]; }
  return {stops, firsts: sumViews(days.map(card => card.firsts)), shared: sumViews(days.map(card => card.shared)), everything: sumViews(days.map(card => card.everything)), pairs: each(PAIRS, pair => sumViews(days.map(card => card.pairs[pair]))), pushDays,
    last: each(TOOLS, tool => days.map(card => card.last[tool]).sort().at(-1) || ''), best: each(TOOLS, tool => newest.flatMap(card => card.best[tool]).slice(0, 3)),
    noisy: each(TOOLS, tool => newest.flatMap(card => card.noisy[tool]).slice(0, 3))};
}
