// Connect Gmail through Truto (api/gmail-truto.js): the Truto API key stays in this Worker; the app gets a one-time connect link for its own tenant, the account id
// handed to the app on the consenting browser's machine, and a 15-minute session token for that tenant only. Nothing is kept.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import * as gmail from '../../../api/gmail-truto.js';
import {handedOff} from '../shared/handoff-form.js';

const TENANT = 't'.repeat(43);
const STATE = 's'.repeat(43);
const env = () => ({TRUTO_API_TOKEN: 'truto-key'});
const post = (path, body) => new Request(`https://site.test${path}`, {method: 'POST', body: JSON.stringify(body)});
const truto = answer => { const calls = []; const fetcher = async (url, init) => { calls.push({url, init, body: JSON.parse(init.body)}); return new Response(JSON.stringify(answer), {status: answer.status || 200}); }; return {calls, fetcher}; };

test('link asks Truto for a link token for the app\'s tenant, coming back here with the app\'s state, and gives the connect page', async () => {
  const {calls, fetcher} = truto({link_token: 'lt-1'});
  const response = await gmail.link(post('/api/gmail/link', {tenant: TENANT, state: STATE}), env(), fetcher);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).url, 'https://app.truto.one/connect-account?link_token=lt-1');
  assert.equal(calls[0].url, 'https://api.truto.one/link-token');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer truto-key');
  assert.deepEqual(calls[0].body, {tenant_id: TENANT, redirect_uri: `https://site.test/api/gmail/callback?state=${STATE}`});
});

test('the Truto key never reaches the app: not in a link answer, not in a session answer', async () => {
  const linked = await (await gmail.link(post('/api/gmail/link', {tenant: TENANT, state: STATE}), env(), truto({link_token: 'lt-1'}).fetcher)).text();
  const session = await (await gmail.session(post('/api/gmail/session', {tenant: TENANT}), env(), truto({session_token: 'st-1', expires_in: 900}).fetcher)).text();
  assert.ok(!linked.includes('truto-key') && !session.includes('truto-key'));
});

test('a short or missing tenant or state, a GET, or no key: refused before Truto is asked', async () => {
  const {calls, fetcher} = truto({link_token: 'lt-1'});
  assert.equal((await gmail.link(post('/api/gmail/link', {tenant: 'short', state: STATE}), env(), fetcher)).status, 400);
  assert.equal((await gmail.link(post('/api/gmail/link', {tenant: TENANT}), env(), fetcher)).status, 400);
  assert.equal((await gmail.link(new Request('https://site.test/api/gmail/link'), env(), fetcher)).status, 400);
  assert.equal((await gmail.session(post('/api/gmail/session', {}), env(), fetcher)).status, 400);
  assert.equal((await gmail.link(post('/api/gmail/link', {tenant: TENANT, state: STATE}), {}, fetcher)).status, 503);
  assert.equal((await gmail.session(post('/api/gmail/session', {tenant: TENANT}), {}, fetcher)).status, 503);
  assert.equal(calls.length, 0);
});

test('the callback hands the account id to the app\'s own socket in a form body; a failed connect hands nothing', async () => {
  const back = gmail.callback(new Request(`https://site.test/api/gmail/callback?state=${STATE}&result=success&integration=gmail&integrated_account_id=acc-1`));
  const sent = await handedOff(back);
  assert.equal(sent.action, 'http://127.0.0.1:47111/gmail-connect/callback');
  assert.deepEqual(sent.fields, {state: STATE, integrated_account_id: 'acc-1', integration: 'gmail'});
  const failed = gmail.callback(new Request(`https://site.test/api/gmail/callback?state=${STATE}&result=error&error=<b>denied</b>`));
  assert.equal(failed.status, 400);
  assert.ok(!(await failed.text()).includes('<b>'), 'Truto\'s error words are shown as text');
  assert.equal(gmail.callback(new Request('https://site.test/api/gmail/callback?state=x&result=success&integrated_account_id=a')).status, 400);
});

test('session gives a 15-minute Truto token for this tenant only; a Truto refusal is a 502 with its words', async () => {
  const {calls, fetcher} = truto({session_token: 'st-1', expires_in: 900});
  const response = await gmail.session(post('/api/gmail/session', {tenant: TENANT}), env(), fetcher);
  assert.deepEqual(await response.json(), {ok: true, token: 'st-1', expires_in: 900});
  assert.deepEqual(calls[0].body, {tenant_id: TENANT, expires_in: 900});
  assert.equal(calls[0].url, 'https://api.truto.one/session-token');
  const refused = await gmail.session(post('/api/gmail/session', {tenant: TENANT}), env(), truto({status: 401, message: 'bad key'}).fetcher);
  assert.equal(refused.status, 502);
  assert.match((await refused.json()).error, /bad key/);
});

test('a JSON null body is a 400, and a Truto that never answers is a 502, not a hung or failed request', async () => {
  const nullBody = path => new Request(`https://site.test${path}`, {method: 'POST', body: 'null'});
  assert.equal((await gmail.link(nullBody('/api/gmail/link'), env(), truto({}).fetcher)).status, 400);
  assert.equal((await gmail.session(nullBody('/api/gmail/session'), env(), truto({}).fetcher)).status, 400);
  let signal;
  const stalled = async (url, init) => { signal = init.signal; throw new DOMException('timed out', 'TimeoutError'); };
  const response = await gmail.session(post('/api/gmail/session', {tenant: TENANT}), env(), stalled);
  assert.equal(response.status, 502);
  assert.ok(signal instanceof AbortSignal, 'every Truto call carries a time limit');
});
