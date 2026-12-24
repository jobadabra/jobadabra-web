// tools/api-protection.mjs reads each endpoint's checks and limits from the code, for /admin/operations/endpoints. A wrong read would tell the owner an endpoint is guarded when it is not.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generate, scan} from '../../tools/api-protection.mjs';
import {fileURLToPath} from 'node:url';

const source = `
const PER_DAY = 3;
async function who(request, env) { return installOf(request, env); }
export async function handle(request, env) {
  if (request.method === 'GET') return isOwner(request, env) ? list(env) : no();
  const install = await who(request, env);
  if (given.length > PER_DAY) return no();
}
export async function open(request) { return json({ok: true}); }
export async function ready(request, env) {
  const sub = url.pathname.slice(11);
  if (!['a', 'b'].includes(sub)) return json({error: 'not found'}, 404);
  if (sub === 'a') {
    return await installOf(request, env);
  }
  if (sub === 'b') return await batchOf(env, request);
}
`;
const row = (path, fn) => ({path, fn, file: 'x.js', cls: 'app'});

test('a check, the helper it hides in, and a check of one method only', () => {
  const got = scan(row('/api/x', 'handle'), () => source);
  assert.deepEqual(got.checks, ["the computer's own key", "the owner's sign-in or script key (part of its requests)"]);
  assert.deepEqual(got.limits, ['PER_DAY = 3']);
});

test('a handler with no check says none, and a missing handler says nothing', () => {
  assert.deepEqual(scan(row('/api/y', 'open'), () => source), {checks: [], limits: []});
  assert.equal(scan(row('/api/y', 'gone'), () => source), null);
});

test('a sub-route gets its own branch, not its neighbour\'s', () => {
  assert.deepEqual(scan(row('/api/ready/a', 'ready'), () => source).checks, ["the computer's own key"]);
  assert.deepEqual(scan(row('/api/ready/b', 'ready'), () => source).checks, ['the pass of one cloud forms run']);
});

// Which endpoint has which check is never written down here (this repo is public): only that the reader works on the real code at all.
test('on the real code the handlers are found and each kind of guard is recognised somewhere', async () => {
  const found = Object.values(await generate(fileURLToPath(new URL('../../', import.meta.url))));
  assert.ok(found.length > 200, `${found.length} handlers read`);
  const said = found.flatMap(one => one.checks).join();
  for (const kind of ["own key", "owner's sign-in", 'phone', "provider's signature", 'GitHub Actions', 'the secret']) assert.ok(said.includes(kind), `no handler reads as checking ${kind}`);
});
