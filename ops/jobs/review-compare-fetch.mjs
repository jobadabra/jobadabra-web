#!/usr/bin/env node
// Reads from GitHub what each code reviewer (Gitar, Codex, Claude) did on the pull requests of a window, for ops/jobs/review-compare.mjs. Read-only, no AI.
//   node ops/jobs/review-compare-fetch.mjs --repo jobadabra/jobadabra --from 2026-12-01 --to 2026-12-31 --out <dir>
// One file per page of pull requests, kept in --out (they hold review texts: a private folder, never committed); a run that stops goes on from where it was,
// and a later call with an older --from only reads the pages that are still missing. A page keeps every pull request of it: the counting picks the days.
import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';

const GITAR_APP = 827041;   // the app that puts the "Gitar" check on a head
const RESERVE = Number(process.env.REVIEW_RESERVE || 2000);   // GraphQL points left for whoever shares this account; the workflow's own token sets it low

const QUERY = `query($owner:String!,$name:String!,$after:String){
 rateLimit{remaining resetAt cost}
 repository(owner:$owner,name:$name){pullRequests(first:8,after:$after,orderBy:{field:CREATED_AT,direction:DESC}){pageInfo{hasNextPage endCursor}
  nodes{number createdAt mergedAt closedAt additions deletions
   commits(last:60){totalCount nodes{commit{oid committedDate
     first:checkSuites(first:1){nodes{createdAt}}
     gitar:checkSuites(first:1,filterBy:{appId:${GITAR_APP}}){nodes{checkRuns(first:2){nodes{startedAt completedAt conclusion}}}}}}}
   reviews(first:80){totalCount nodes{author{login} state submittedAt commit{oid} body}}
   comments(first:80){totalCount nodes{author{login} createdAt body}}
   reviewThreads(first:60){totalCount nodes{isResolved isOutdated path line originalLine comments(first:8){nodes{author{login} createdAt url originalCommit{oid} body}}}}}}}}`;

const arg = name => { const at = process.argv.indexOf(`--${name}`); return at < 0 ? '' : process.argv[at + 1]; };
const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function ask(variables) {
  const args = ['api', 'graphql', '-f', `query=${QUERY}`, ...Object.entries(variables).filter(([, value]) => value).flatMap(([key, value]) => ['-f', `${key}=${value}`])];
  for (let attempt = 1, limited = 0; ; attempt++) {
    try {
      // gh on this kind of machine may print a hint after the JSON: only the first line is the answer.
      return JSON.parse(execFileSync('gh', args, {encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe']}).split('\n')[0]).data;
    } catch (error) {
      // The limit is shared with the repo's other workflows: used up mid-run is a wait, not a failure (up to an hour and a half).
      if (/rate limit/i.test(`${error.stdout || ''}${error.stderr || ''}`) && ++limited <= 9) { console.log('the GitHub limit is used up: waiting 10 minutes'); pause(600_000); attempt--; continue; }
      if (attempt >= 4) throw error;
      pause(attempt * 5000);
    }
  }
}

// The long texts are cut: the verdict, the severity and the reply's first lines are all that is read.
const trim = node => { for (const list of [node.reviews.nodes, node.comments.nodes]) for (const item of list) item.body = item.body.slice(0, 6000);
  for (const thread of node.reviewThreads.nodes) for (const comment of thread.comments.nodes) comment.body = comment.body.slice(0, 2500);
  return node; };

const [owner, name] = arg('repo').split('/'), from = arg('from'), out = path.join(arg('out'), name || '');
if (!owner || !name || !from || !arg('out')) { console.error('usage: --repo owner/name --from YYYY-MM-DD --out <dir>'); process.exit(2); }
mkdirSync(out, {recursive: true});
let after = '', kept = 0;
for (let page = 0; ; page++) {
  const file = path.join(out, `page-${String(page).padStart(4, '0')}.json`);
  let saved;
  if (existsSync(file)) saved = JSON.parse(readFileSync(file, 'utf8'));
  else {
    const data = ask({owner, name, after}), pulls = data.repository.pullRequests;
    saved = {next: pulls.pageInfo.hasNextPage ? pulls.pageInfo.endCursor : '', oldest: pulls.nodes.at(-1)?.createdAt || '',
      prs: pulls.nodes.map(trim)};
    writeFileSync(file, JSON.stringify(saved));
    const {remaining, resetAt, cost} = data.rateLimit;
    if (page % 10 === 0) console.log(`${name} page ${page}: down to ${saved.oldest.slice(0, 10)}, cost ${cost}, ${remaining} points left`);
    if (remaining < RESERVE) { console.log(`waiting for the GitHub limit to reset at ${resetAt}`); pause(Math.max(0, Date.parse(resetAt) - Date.now()) + 5000); }
    else pause(700);
  }
  kept += saved.prs.filter(node => node.createdAt >= from).length;
  if (!saved.next || saved.oldest < from) break;
  after = saved.next;
}
console.log(`${name}: ${kept} pull requests since ${from}`);
