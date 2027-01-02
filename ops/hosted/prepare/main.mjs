// The prepare container's server: POST /run {token, site, kind?} starts one job (run.mjs; kind 'fill': fill.mjs), answers 202 at once and works on; what came of it is in the account's copy. One run at a time, as the Worker gives a
// container one job (off; not deployed).
import http from 'node:http';
import {runFill} from './fill.mjs';
import {draftInPython, runPrepare} from './run.mjs';
import {BROWSER_ARGS, headlessWindows} from './window.mjs';

// The run's token goes to our own site and nowhere else: any other address is refused, and a redirect is an error, never followed with the token.
export const OWN_SITE = /^https:\/\/www\.jobadabra\.top$/;
const sender = (site, token) => async body => (await fetch(`${site}/api/store/prepare`, {method: 'POST', redirect: 'error', headers: {'x-run-token': token, 'content-type': 'application/json'}, body: JSON.stringify(body)})).json();

/** A headless Chromium of this run's own. -> {BrowserWindow, close}. */
async function openWindows() {
  const {chromium} = await import('playwright');
  const browser = await chromium.launch({args: BROWSER_ARGS});
  const windows = await headlessWindows(browser).catch(async error => { await browser.close().catch(() => {}); throw error; });
  return {BrowserWindow: windows.BrowserWindow, close: () => browser.close()};
}

// A fill opens an employer's real page: never without the egress floor under it (nothing private is reachable from the page).
async function fillOnce(send) {
  const [{chromium}, {startFloor}, {fillForReview}] = await Promise.all([import('playwright'), import('../ready-fill/egress-floor.mjs'), import('../../desktop/ready-fill/review.mjs')]);
  const floor = await startFloor();
  try { return await runFill(send, {review: fillForReview, chromium, extraArgs: floor.args}); } finally { await floor.close(); }
}

// A log line holds a short code only: an answer from the site must not be able to put a person's facts in it.
const codeOf = error => (/^[a-z0-9 -]{1,40}$/.test(String(error)) ? String(error) : 'other');

export function server({fill = fillOnce, open = openWindows, run = runPrepare, allowed = OWN_SITE, finished = () => {}} = {}) {
  let busy = false;
  const work = async (site, token, kind) => {
    let windows;
    try {
      let result;
      if (kind !== 'fill') {
        windows = await open();
        result = await run(sender(site, token), {draft: () => draftInPython({site, token}), BrowserWindow: windows.BrowserWindow, log: () => {}});
        // The same press goes on to fill: the site turned this run into a fill when the documents were kept. The documents' browser is closed first.
        if (result?.next === 'fill') { await windows.close().then(() => { windows = null; }, error => console.error(`prepare close failed: ${error?.name}`)); }   // not closed: tried again below
      }
      if (kind === 'fill' || result?.next === 'fill') result = await fill(sender(site, token));
      if (result?.ok === false) console.error(`prepare run ended: ${codeOf(result.error)}`);
      finished(result);
    } catch (error) {
      console.error(`prepare run failed: ${error.name}`);   // the name only: a message may quote the person's facts
      await sender(site, token)({action: 'end'}).catch(() => {});
      finished({ok: false, error: 'failed'});
    } finally { await windows?.close().catch(error => console.error(`prepare close failed: ${error?.name}`)); busy = false; }   // a browser that already died must not leave it busy for good
  };
  return http.createServer(async (request, response) => {
    const say = (status, body) => { response.writeHead(status, {'content-type': 'application/json'}); response.end(JSON.stringify(body)); };
    if (request.method !== 'POST' || request.url !== '/run') return say(404, {ok: false});
    let given;
    try { let text = ''; for await (const chunk of request) text += chunk; given = JSON.parse(text); } catch { return say(400, {ok: false}); }
    const token = String(given?.token || ''), site = String(given?.site || '');
    if (!token || !allowed.test(site)) return say(400, {ok: false});
    if (busy) return say(409, {ok: false, error: 'busy'});
    busy = true;
    say(202, {ok: true});
    work(site, token, given.kind === 'fill' ? 'fill' : 'prepare');
  });
}

if (process.argv[1] === new URL(import.meta.url).pathname) server().listen(8080);
