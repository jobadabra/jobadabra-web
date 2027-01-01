// By hand: several public forms through "Try one form", one at a time, each counted first in the machine-wide ledger of live visits (3 a host a day, a host that showed a block page rests).
// --go starts hand-started runs that use AI and visit real employers' forms, so it needs the owner's yes each time.
// Usage: node tools/try-forms.mjs <list of https addresses, one per line, each may be followed by a tab and the job's place> <results.tsv> [--go]. Without --go it only says what it would run. Nothing is sent: the workflow fills and never submits.
// Run it through tools/site-run.sh (it imports the app's ledger). An address already in the results file is not visited again.
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {markBlocked} from '../desktop/e2e/lib/site-ledger.mjs';

const REPO = 'jobadabra/jobadabra-web', WORKFLOW = 'try-form.yml';

/** Counts one visit of `url` in the ledger, or says why not. Its own process each time: the ledger counts one process's repeat visits once. -> {ok, why?} */
export function take(url, env = process.env) {
  const code = `import {guardLiveVisit} from ${JSON.stringify(new URL('../desktop/e2e/lib/site-ledger.mjs', import.meta.url).href)}; guardLiveVisit(process.argv[1], {who: 'try-forms'});`;
  try { execFileSync(process.execPath, ['--input-type=module', '-e', code, url], {env, stdio: ['ignore', 'ignore', 'pipe']}); return {ok: true}; }
  catch (error) { return {ok: false, why: String(error.stderr || error.message).match(/SiteLimitError: (site-ledger: [^\n]*)/)?.[1] || 'refused'}; }
}

const gh = (...args) => execFileSync('gh', args, {encoding: 'utf8', maxBuffer: 64 * 1024 * 1024}).trim();
const sleep = ms => new Promise(done => setTimeout(done, ms));
/** One run of the workflow on `url` -> {id, summary} (summary null when the run printed none). The run is the one the dispatch returns, never "the newest": a run started by hand at the same moment would give its figures to this form. */
async function runOne(url, ref, place = '') {
  const id = gh('workflow', 'run', WORKFLOW, '-R', REPO, '--ref', ref, '-f', `url=${url}`, ...(place ? ['-f', `place=${place}`] : [])).match(/\/actions\/runs\/(\d+)/)?.[1];
  if (!id) throw new Error('the dispatch gave no run address (a newer gh prints it)');
  let state = '';
  for (let i = 0; i < 40 && state !== 'completed'; i++) { await sleep(45000); state = gh('run', 'view', id, '-R', REPO, '--json', 'status', '--jq', '.status'); }
  if (state !== 'completed') throw new Error(`run ${id} did not finish in time`);
  const line = gh('run', 'view', id, '-R', REPO, '--log').match(/\{"vcpu".*\}/)?.[0];
  return {id, summary: line ? JSON.parse(line) : null};
}

async function main([list, results, flag], ref = process.env.TRY_REF || 'main') {
  if (!list || !results) throw new Error('usage: node tools/try-forms.mjs <list> <results.tsv> [--go]');
  const done = new Set(fs.existsSync(results) ? fs.readFileSync(results, 'utf8').split('\n').map(line => line.split('\t')[0]) : []);
  const todo = fs.readFileSync(list, 'utf8').split('\n').map(line => line.trim()).filter(line => line.startsWith('https://')).map(line => { const [url, ...place] = line.split('\t'); return {url: url.trim(), place: place.join(' ').trim()}; }).filter(({url}) => !done.has(url));
  if (flag !== '--go') return console.log(`${todo.length} to run, ${done.size && done.size - 1} already in ${results}. Nothing was visited (add --go).`);
  for (const {url, place} of todo) {
    const counted = take(url);
    if (!counted.ok) { console.log(`left for later: ${counted.why}`); continue; }
    let run;
    try { run = await runOne(url, ref, place); }
    catch (error) { console.log(`${url}: ${error.message}; its visit stays counted: stopped`); return; }
    const {id, summary} = run;
    fs.appendFileSync(results, `${url}\t${id}\t${JSON.stringify(summary)}\n`);
    if (summary?.humanCheck || summary?.wall) markBlocked(url, summary.wall || 'a robot check');
    if (!summary) { console.log(`run ${id} printed no summary: stopped, look at it first`); return; }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));
