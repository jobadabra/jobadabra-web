// /admin/operations/gmail-push: is Gmail push set up at Truto, and do pushes arrive (api/gmail-push.js). One button, "Set up": it installs Truto's Emails model; the rest follows by itself, for the owner's mailbox only
// while GMAIL_PUSH is "owner". Owner only (the usual 404 for anyone else), a POST from this page (same origin). Shows no address and no full id. `push` is api/gmail-push.js, handed in by the router (workers/www): admin/ never imports api/. Guard: test/unit/api/gmail-push.test.js.
import {isOwner} from '../shared/auth.js';
import {digestOf} from '../shared/guard.js';
import {esc} from '../shared/html.js';
import {CHIP_STYLE, chip} from './chip.js';

const PATH = '/admin/operations/gmail-push';
const NOT_FOUND = () => new Response('Not found', {status: 404});
const stamp = value => (value ? esc(String(value).slice(0, 16).replace('T', ' ')) : 'not yet');
const WHO = {off: 'off for everyone', owner: 'your mailbox only', on: 'everyone'};

async function collect(push, env, now) {
  const setup = Object.fromEntries((await env.STATS.prepare('SELECT name, at, secret IS NOT NULL AS sealed FROM gmail_push_setup').all()).results.map(row => [row.name, row]));
  const {results} = await env.STATS.prepare('SELECT * FROM gmail_push ORDER BY seen_at DESC LIMIT 200').all();
  const day = now.toISOString().slice(0, 10);
  const boxes = await Promise.all(results.map(async row => ({id: (await digestOf(row.install)).slice(0, 8), yours: push.isOwnInstall(env, row.install), works: push.working(row, now), failed: row.failed || '',
    watched: row.watched_at, pushed: row.pushed_at, reads: row.day === day ? row.reads : 0})));
  return {who: WHO[env.GMAIL_PUSH] ? env.GMAIL_PUSH : 'off', model: setup.model?.at || '', webhook: setup.webhook?.sealed ? setup.webhook.at : '', boxes, most: push.READS_A_DAY};
}

function page({who, model, webhook, boxes, most, error = ''}) {
  const next = !model ? 'Not set up yet.' : who === 'off' ? 'Ready at Truto. Nothing more happens while push is off.' : !webhook ? 'The next step runs by itself within about 10 minutes.' : !boxes.length ? 'Waiting for your app to say which mailbox is yours.' : '';
  const rows = boxes.map(box => `<tr><td>${esc(box.id)}${box.yours ? ' (you)' : ''}</td><td>${box.works ? chip('arrives', 'good') : box.failed ? chip(`failed: ${esc(box.failed)}`, 'bad') : box.watched ? chip('silent', 'warn') : chip('starting', 'warn')}</td>
<td>${stamp(box.pushed)}</td><td>${stamp(box.watched)}</td><td>${box.reads} of ${most}</td></tr>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Gmail push · Admin</title><link rel="icon" href="/favicon-32.png">
<style>.card{padding:16px;margin-bottom:12px}h2{margin:0 0 8px}form{margin:12px 0 0}table{width:100%}th,td{padding:8px 5px;text-align:left}
button.primary{background:#f5b54a;color:#0b0d10;border:1px solid #f5b54a;border-radius:8px;padding:7px 12px;font:inherit;font-weight:600;cursor:pointer}
.notice{padding:10px 14px;margin-bottom:12px;border:1px solid #e5484d;border-radius:10px;color:#e5484d}
${CHIP_STYLE}
</style></head><body><main>
<header><h1>📬 Gmail push</h1><span class="muted">only you see this page · push: ${WHO[who]}</span></header>
${error ? `<div class="notice" role="alert">${esc(error)}</div>` : ''}
<section class="card"><h2>Setup at Truto</h2><table><tr><td>1. Mail events installed</td><td>${stamp(model)}</td></tr><tr><td>2. Truto tells our server</td><td>${stamp(webhook)}</td></tr></table>
${next ? `<p class="muted">${next}</p>` : ''}${model ? '' : `<form method="post"><button class="primary">Set up</button></form><p class="muted">Installs Truto's mail events, free until 9 January. It touches no mailbox.</p>`}</section>
<section class="card"><h2>Mailboxes</h2><small class="muted">Each is renewed once a day; Google then sends one push, which proves they arrive. Times in UTC.</small>
<table><tr><th>Install</th><th>Pushes</th><th>Last push</th><th>Renewed</th><th>Reads today</th></tr>${rows || '<tr><td colspan="5" class="muted">None yet.</td></tr>'}</table></section>
</main></body></html>`;
}

export const view = push => async (request, env, now = new Date(), fetcher = fetch) => {
  if (!await isOwner(request, env, now.getTime()) || !env.STATS) return NOT_FOUND();
  if (!['GET', 'POST'].includes(request.method)) return new Response('Method not allowed', {status: 405});
  let error = '';
  if (request.method === 'POST') {
    if (request.headers.get('Origin') !== new URL(request.url).origin) return NOT_FOUND();   // a form on another site cannot post here
    const done = await push.setUp(env, fetcher, now);
    if (done.ok) return new Response(null, {status: 303, headers: {Location: PATH}});
    error = `Not set up: ${done.why}. Nothing changed; you can try again.`;
  }
  return new Response(page({...await collect(push, env, now), error}), {status: error ? 502 : 200, headers: {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex'}});
};
