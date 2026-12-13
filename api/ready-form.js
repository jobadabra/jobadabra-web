// The catching form of the first real test: a made-up job's application page on our own site that counts every Submit, so a run that presses twice is seen and no employer is ever asked.
// Invariants: it answers only while a test install is named, and only at that install's own addresses (shared/ready-test.js ownsForm), so a stranger can neither fill it nor use up its room; a catch keeps the field names and how long each value was, never a value or a file; every catch is its own object, so two presses at the same
// moment are two. It lies under ready/test-form/catch/, which the 24-hour sweep of api/ready-erase.js also empties. Guard: test/unit/api/ready/ready-test-installs.test.js.
import {cardPage} from '../shared/card-page.js';
import {FORM_PATH, maxMicro, ownsForm, testCost} from '../shared/ready-test.js';
import {listed as objectsOf} from './ready-kept.js';

const PREFIX = 'ready/test-form/catch/', MAX_BODY = 8 * 1024 * 1024, MAX_CATCHES = 200, MAX_FIELDS = 40;
const page = (title, body) => cardPage({title, body: `${body}<small>Practice Co is made up. Nothing you send here reaches an employer.</small>`});
const FORM = `<style>form.fields :is(input,textarea){display:block;width:100%;font:inherit}</style><p>Practice Co, Zurich</p><h2>Apply for this job</h2><form class="fields" method="post" enctype="multipart/form-data">
<label for="first_name">First name *</label><input id="first_name" name="first_name" autocomplete="given-name" required>
<label for="last_name">Last name *</label><input id="last_name" name="last_name" autocomplete="family-name" required>
<label for="email">Email *</label><input id="email" name="email" type="email" autocomplete="email" required>
<label for="phone">Phone *</label><input id="phone" name="phone" type="tel" autocomplete="tel" required>
<label for="resume">CV (PDF) *</label><input id="resume" name="resume" type="file" accept=".pdf" required>
<label for="permit">Are you allowed to work in Switzerland? *</label><select id="permit" name="permit" required><option value="">Please choose</option><option>Yes</option><option>No</option></select>
<label for="why">Why do you want to work here?</label><textarea id="why" name="why" rows="5"></textarea>
<button type="submit">Submit application</button></form>`;

/** GET shows the form of one made-up job, POST catches its Submit. `sub`: the path after /api/ready/ ("form/<job>"). */
export async function catchingForm(request, env, sub, now = new Date()) {
  const job = sub.slice('form/'.length);
  if (!await ownsForm(env, job)) return new Response('Not found', {status: 404});
  if (request.method === 'GET') return page('Office Assistant at Practice Co', FORM);
  if (request.method !== 'POST') return new Response('Use GET or POST', {status: 405});
  const length = request.headers.get('content-length');
  if (!length || !(Number(length) <= MAX_BODY)) return new Response('Too large', {status: 413});   // no length given: refused too
  if ((await objectsOf(env, PREFIX)).length >= MAX_CATCHES) return new Response('Too many', {status: 429});
  const given = await request.formData().catch(() => null), fields = {};
  // An unreadable body is still a press: it is counted, with no fields.
  if (given) for (const [name, value] of [...given].slice(0, MAX_FIELDS)) fields[name.slice(0, 40)] = typeof value === 'string' ? value.length : value.size;
  await env.HOSTED_STATE.put(`${PREFIX}${job}/${crypto.randomUUID()}.json`, new TextEncoder().encode(JSON.stringify({at: now.toISOString(), fields})));
  return page('Application received', '<p>Thank you, your application has been received.</p>');
}

/** GET: every catch, how many per job, and what the test runs cost so far; DELETE: the catches go. Only a named install's own key (api/ready.js checks it). */
export async function caught(request, env) {
  const objects = await objectsOf(env, PREFIX), json = data => Response.json(data, {headers: {'Cache-Control': 'no-store'}});
  if (request.method === 'DELETE') { for (const object of objects) await env.HOSTED_STATE.delete(object.key); return json({ok: true, deleted: objects.length}); }
  if (request.method !== 'GET') return Response.json({ok: false, error: 'Use GET or DELETE'}, {status: 405});
  const jobs = {};
  for (const {key} of objects) {
    const job = key.slice(PREFIX.length).split('/')[0], kept = await env.HOSTED_STATE.get(key);
    if (kept) (jobs[job] ||= []).push(JSON.parse(new TextDecoder().decode(await kept.arrayBuffer())));
  }
  const {micro, openMicro} = await testCost(env);
  return json({ok: true, form: `${new URL(request.url).origin}${FORM_PATH}`, presses: objects.length, jobs, costUsd: micro / 1e6, stillOpenUsd: openMicro / 1e6, maxUsd: maxMicro(env) / 1e6});
}
