// /admin/agents/ai-code-review: which code reviewer (Gitar, Codex, Claude) catches the real bugs, and what each costs (owner, 1 Jan 2027: "publish them in Admin UI").
// Two tables from stored rows only (agent_coding_days): kind "reviews-table" (counts of one period) and kind "review-prices" (money paid only for reviews, set by the owner).
// No number or price is written in code: this repo is public. A tool with no price says "price not set", never $0. Guard: test/unit/admin/code-review.test.js.
import {esc} from '../shared/html.js';
import {viewer, remember} from '../shared/auth.js';

const NAMES = {gitar: 'Gitar', codex: 'Codex', claude: 'Claude'}, TOOLS = Object.keys(NAMES);
const count = value => Math.max(0, Math.round(Number(value) || 0));
const share = (n, of) => (count(of) ? `<b>${Math.round(count(n) / count(of) * 100)}%</b> <span class="muted">${count(n)} of ${count(of)}</span>` : '<span class="muted">no data</span>');
const name = set => set.map(tool => NAMES[tool]).join(' + ');

// What a set of tools costs on top: only money paid for reviews alone. A plan also used for other work adds nothing extra.
export function extraCost(set, prices) {
  if (set.some(tool => !prices?.[tool])) return 'price not set';
  const paid = set.filter(tool => prices[tool].extra);
  if (!paid.length) return 'none <span class="muted">(plan used for other work too)</span>';
  if (paid.some(tool => !(Number(prices[tool].usd) > 0))) return 'price not set';
  return `$${Math.round(paid.reduce((total, tool) => total + Number(prices[tool].usd), 0) * 100) / 100} a month`;
}

const table = (head, rows) => `<div class="cr-scroll"><table><thead><tr>${head.map(cell => `<th>${cell}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;

// The best pair, by the bugs that hurt users, then all real bugs: all three together is 100% by definition, so it is not marked.
export const bestPair = combos => combos.filter(row => row.tools.length === 2 && count(row.caught) > 0).sort((a, b) => count(b.hurt) - count(a.hurt) || count(b.caught) - count(a.caught))[0];
export const combosOf = data => (Array.isArray(data?.combos) ? data.combos : []).map(row => ({...row, tools: [...new Set(Array.isArray(row.tools) ? row.tools : [])].filter(tool => TOOLS.includes(tool))})).filter(row => row.tools.length);
export const pairName = row => name(row.tools);

function body(data, prices) {
  const tools = (Array.isArray(data.tools) ? data.tools : []).filter(row => TOOLS.includes(row.id));
  const combos = combosOf(data), best = bestPair(combos);
  const perTool = tools.map(row => `<tr><td>${NAMES[row.id]}</td><td>${share(row.caught, data.real)}</td><td>${share(row.hurt, data.hurt)}</td><td>${share(row.real, row.notes)}</td><td>${share(row.noise, row.notes)}</td><td>${extraCost([row.id], prices)}</td></tr>`).join('');
  const perSet = combos.map(row => `<tr${row === best ? ' class="cr-best"' : ''}><td>${esc(name(row.tools))}${row === best ? ' <span class="cr-tag">★ best pair</span>' : ''}</td><td>${share(row.caught, data.real)}</td><td>${share(row.hurt, data.hurt)}</td><td>${extraCost(row.tools, prices)}</td></tr>`).join('');
  return `<p class="muted">${esc(data.from)} to ${esc(data.to)} · <b>${count(data.versions)} versions all three reviewed</b> (${count(data.prs)} pull requests) · ${count(data.real)} real bugs, ${count(data.hurt)} of them would hurt a user</p>
<section class="card"><h2>Each tool</h2>${table(['Tool', 'Real bugs caught', 'Caught of those that hurt users', 'Notes that were real bugs', 'Noisiness', 'Extra cost'], perTool)}</section>
<section class="card"><h2>Which to pay for</h2>${table(['Tools', 'Real bugs caught', 'Caught of those that hurt users', 'Extra cost'], perSet)}</section>
<p class="muted cr-limits">Only bugs that at least one of the three found can be counted, so all three together is 100% by definition; noise is a note that was rejected, wrong, or the tool repeating itself.<br>
Which bugs hurt users was sorted by a Claude session reading them, not by a person, and Claude is one of the tools compared; a Claude session also checked the ${count(data.checked)} sample notes.</p>`;
}

const STYLE = 'section.card{margin-bottom:16px}.cr-scroll{overflow-x:auto}.cr-best td{background:rgba(94,196,122,.12)}.cr-tag{color:#5ec47a;font-size:12px;white-space:nowrap}.cr-limits{font-size:12.5px}td .muted{white-space:nowrap}';

// rows: [{kind, day, card}] oldest first -> the page. The newest numbers, with the newest prices that have started.
export function page(rows, now = new Date()) {
  const newest = kind => { const row = rows.filter(item => item.kind === kind && item.day <= now.toISOString().slice(0, 10)).at(-1); try { return row ? JSON.parse(row.card) : null; } catch { return null; } };
  const data = newest('reviews-table');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>AI code review · Agent Coding · Admin</title>
<link rel="icon" href="/favicon-32.png"><style>${STYLE}</style></head><body><main><header><h1>🔍 AI code review</h1></header>
${data ? body(data, newest('review-prices')) : '<p class="muted">No numbers stored yet.</p>'}</main></body></html>`;
}

export async function view(request, env, now = new Date()) {
  if (!await viewer(request, env)) return new Response('Not found', {status: 404});
  const url = new URL(request.url);
  if (url.searchParams.has('key')) return remember(url, env, request);
  // A read that fails is said as such: "no numbers yet" would be untrue.
  let rows;
  try { rows = (await env.STATS.prepare('SELECT kind, day, card FROM agent_coding_days WHERE kind IN (\'reviews-table\', \'review-prices\') ORDER BY day').all()).results || []; }
  catch { return new Response('Could not read the numbers. Try again later.', {status: 503, headers: {'Cache-Control': 'no-store'}}); }
  return new Response(page(rows, now), {headers: {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex'}});
}
