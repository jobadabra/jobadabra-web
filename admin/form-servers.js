// /admin/operations/form-servers: do our form servers work now, and the one button that stops everything they do, for everyone (api/ready-stop-all.js). Counts and times only: no person, job or employer.
// Owner only (the usual 404 for anyone else), a POST from this page (same origin). `servers` is api/ready-stop-all.js, handed in by the router (workers/www): admin/ never imports api/. Guard: test/unit/admin/form-servers.test.js.
import {isOwner} from '../shared/auth.js';
import {esc} from '../shared/html.js';
import {CHIP_STYLE, chip} from './chip.js';

const PATH = '/admin/operations/form-servers';
const NOT_FOUND = () => new Response('Not found', {status: 404});
const time = value => esc(String(value).slice(0, 16).replace('T', ' '));
const some = (n, one, more) => `${n} ${n === 1 ? one : more}`;

function page({stopped, now, last}, error = '') {
  const left = stopped?.pressed ? `<p><b>${some(stopped.pressed, 'application', 'applications')}</b> may already have been sent when you stopped. ${stopped.pressed === 1 ? 'It was' : 'They were'} left to finish, so nothing is sent twice.</p>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Form servers · Admin</title><link rel="icon" href="/favicon-32.png">
<style>.card{padding:16px;margin-bottom:12px}h2{margin:0 0 8px}form{margin:12px 0 0}table{width:100%}td{padding:8px 5px}td:last-child{text-align:right}
button{border-radius:8px;padding:9px 14px;font:inherit;font-weight:600;cursor:pointer}
button.stop{background:#e5484d;color:#fff;border:1px solid #e5484d}button.start{background:#f5b54a;color:#0b0d10;border:1px solid #f5b54a}
.notice{padding:10px 14px;margin-bottom:12px;border:1px solid #e5484d;border-radius:10px;color:#e5484d}
${CHIP_STYLE}
</style></head><body><main>
<header><h1>🛑 Form servers</h1><span class="muted">only you see this page</span></header>
${error ? `<div class="notice" role="alert">${esc(error)}</div>` : ''}
<section class="card"><h2>${stopped ? chip('Stopped', 'bad') : chip('Working', 'good')}</h2>
${stopped ? `<p>Stopped for everyone since ${time(stopped.at)} UTC. ${some(stopped.runs, 'run was', 'runs were')} ended, and those jobs went back to their people.</p>${left}
<form method="post"><button class="start" name="do" value="start">Take new runs again</button></form><p class="muted">Runs that were stopped do not start again by themselves.</p>`
    : `<p>One press stops every fill and every automatic Send on our servers within seconds, for everyone, you included.</p>
<form method="post"><button class="stop" name="do" value="stop">Stop everything now</button></form><p class="muted">A job whose Send may already be out finishes. Forms kept open for a person stay open, but cannot be sent until you start again.</p>`}</section>
<section class="card"><h2>Right now</h2><table><tr><td>Forms being filled</td><td>${now.running}</td></tr><tr><td>Forms waiting</td><td>${now.waiting}</td></tr><tr><td>Forms kept open for a person</td><td>${now.held}</td></tr><tr><td>Newest run (UTC)</td><td>${last ? time(last) : 'none yet'}</td></tr></table></section>
</main></body></html>`;
}

/** The page and its button. After a press it is loaded again, so a reload presses nothing. */
export const view = servers => async (request, env, now = new Date()) => {
  if (!await isOwner(request, env, now.getTime()) || !env.STATS) return NOT_FOUND();
  if (!['GET', 'POST'].includes(request.method)) return new Response('Method not allowed', {status: 405});
  let error = '';
  if (request.method === 'POST') {
    if (request.headers.get('Origin') !== new URL(request.url).origin) return NOT_FOUND();   // a form on another site cannot post here
    const what = (await request.formData().catch(() => null))?.get('do');
    if (!['stop', 'start'].includes(what)) return new Response('Bad request', {status: 400});
    try {
      const done = await (what === 'stop' ? servers.stopAll(env, now) : servers.startAgain(env));
      if (!done.failed) return new Response(null, {status: 303, headers: {Location: PATH}});
      error = `${some(done.failed, 'run', 'runs')} could not be ended yet. They stop at their next step and cannot send. We try again every 5 minutes.`;
    } catch (problem) { console.error(`form servers ${what}: ${problem.message}`); error = what === 'stop' ? 'Not everything was stopped. Press again.' : 'Nothing changed. Press again.'; }
  }
  const state = await servers.stateOfAll(env);
  return new Response(page(state, error), {status: error ? 502 : 200, headers: {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex'}});
};
