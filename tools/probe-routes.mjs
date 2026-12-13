// Probes every route of docs/site-routes.json with a plain GET on two hosts (the new deploy and production) and prints a Markdown table: status on each and whether they agree.
// Usage: node tools/probe-routes.mjs <new-host> <production-host> [list]. No body, no credentials; prefix routes get a child path. A route is "unrouted" only when it answers 0 or 5xx on the new host.
// Why (13 Dec 2026, run 49123712764): staging has no Truto key on purpose, and its 503 turned every staging deploy red. A 503 whose JSON says `notSetUp: true` is listed, not red, as long as
// production answers below 500; any other 5xx, no answer, or a production that is not set up either stays red. Guard: test/tooling/probe-routes.test.js.
import {readFileSync} from 'node:fs';
const [,, a, b, listPath = 'docs/site-routes.json'] = process.argv;
const routes = JSON.parse(readFileSync(listPath, 'utf8')).routes;
const hit = async (host, path) => {
  try {
    const response = await fetch(host + path, {redirect: 'manual', headers: {'user-agent': 'site-move-probe'}});
    const said = response.status === 503 ? await response.json().catch(() => null) : null;
    return {status: response.status, notSetUp: said?.notSetUp === true};
  } catch { return {status: 0, notSetUp: false}; }
};
const rows = [];
for (const r of routes) {
  const path = r.prefix ? `${r.path}probe` : r.path;
  const [fresh, live] = [await hit(a, path), await hit(b, path)], x = fresh.status, y = live.status;
  rows.push({path, kind: r.kind, x, y, same: x === y, onPurpose: fresh.notSetUp && y > 0 && y < 500});
}
const dead = rows.filter(r => (r.x === 0 || r.x >= 500) && !r.onPurpose), onPurpose = rows.filter(r => r.onPurpose);
const differ = rows.filter(r => !r.same);
console.log(`**${rows.length} routes: ${rows.filter(r => r.same).length} answer the same as production, ${differ.length} differ, ${onPurpose.length} not set up here on purpose, ${dead.length} unrouted (0 or 5xx).**\n`);
console.log('| Route | Kind | New | Production | Same |\n|---|---|---|---|---|');
for (const r of rows) console.log(`| \`${r.path}\` | ${r.kind} | ${r.x} | ${r.y} | ${r.same ? '✅' : r.onPurpose ? 'not set up here' : '⚠️'} |`);
process.exitCode = dead.length ? 1 : 0;
