// The prepare container's server: POST /run {token, site} starts one job (run.mjs), answers 202 at once and works on; what came of it is in the account's copy. One run at a time, as the Worker gives a
// container one job (off; not deployed).
import http from 'node:http';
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

// A log line holds a short code only: an answer from the site must not be able to put a person's facts in it.
const codeOf = error => (/^[a-z0-9 -]{1,40}$/.test(String(error)) ? String(error) : 'other');

export function server({open = openWindows, run = runPrepare, allowed = OWN_SITE, finished = () => {}} = {}) {
  let busy = false;
  const work = async (site, token) => {
    let windows;
    try {
      windows = await open();
      const result = await run(sender(site, token), {draft: () => draftInPython({site, token}), BrowserWindow: windows.BrowserWindow, log: () => {}});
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
    work(site, token);
  });
}

if (process.argv[1] === new URL(import.meta.url).pathname) server().listen(8080);
