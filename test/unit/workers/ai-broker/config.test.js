// Guards the AI broker's deployed config (workers/ai-broker/wrangler.jsonc). The one-time move of its Durable Object from the Worker jobadabra-codex-broker (1 Nov 2026) is done; what stays guarded:
// Why (1 Nov 2026, owner: rename the Worker too): a wrong config creates an EMPTY namespace and the Codex login is lost (seen on the throwaway proof). Since plan 2/2 (13 Nov 2026) the
// login lives under `AiBroker` (copied from `CodexBroker` at the switch, 01:44Z); `CodexBroker` is a deleted tombstone, and AiBroker must keep its name.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read = path => JSON.parse(readFileSync(new URL(`../../../../workers/ai-broker/${path}`, import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
const final = read('wrangler.jsonc');
const source = readFileSync(new URL('../../../../workers/ai-broker/worker.js', import.meta.url), 'utf8');

test('the final config keeps the Worker, the class and the container application the stored login lives under', () => {
  assert.equal(final.name, 'jobadabra-ai-broker');
  assert.deepEqual(final.exports, {CodexBroker: {type: 'durable-object', state: 'deleted'}, AiBroker: {type: 'durable-object', storage: 'sqlite'}, ClaudeHelper: {type: 'durable-object', storage: 'sqlite'}});   // ClaudeHelper (12 Dec 2026): Claude-only helpers, a new class beside AiBroker, never in its place
  assert.match(source, /^export class AiBroker extends doContainer\(DurableObject\) \{$/m);
  assert.doesNotMatch(source, /class CodexBroker/);   // Cloudflare refuses a deleted tombstone whose class is still in the code
  assert.deepEqual(final.durable_objects.bindings, [{name: 'BROKER_NEXT', class_name: 'AiBroker'}, {name: 'CLAUDE_HELPERS', class_name: 'ClaudeHelper'}]);   // its live name: Cloudflare refuses the delete while CodexBroker's name BROKER is reused (#609's release, code 10086)
  assert.match(source, /env\.BROKER_NEXT\.getByName\('broker'\)/);   // the front Worker reads the binding the config declares
  assert.deepEqual(final.containers.map(c => [c.name, c.class_name, c.scheduling_policy]), [['ai-broker-next', 'AiBroker', 'durable_object'], ['ai-broker-claude', 'ClaudeHelper', 'durable_object']]);   // the broker's application name stays first and unchanged: a new name is a new application
  assert.equal(final.migrations, undefined);   // migrations and exports are mutually exclusive
});

test('only the AI broker audience is accepted: the old jobadabra-codex-broker name is gone from the config and the default (7/7, 2 Nov 2026)', () => {
  assert.equal(final.vars.AUDIENCE, 'jobadabra-ai-broker');
  assert.match(source, /env\.AUDIENCE \|\| 'jobadabra-ai-broker'\)/);
  assert.doesNotMatch(source.replace(/^\s*\/\/.*$/gm, ''), /jobadabra-codex-broker/);   // comments may say why; the code may not name it
});

test('the one-time transfer folder is gone and the deploy workflow still refuses a broker without a login', () => {
  const workflow = readFileSync(new URL('../../../../.github/workflows/release-ai-broker.yml', import.meta.url), 'utf8');
  const pattern = workflow.match(/grep -Eq '([^']+)'/)?.[1];   // the gate's own pattern, run on each state /health can say (#285: `starting` is a stored login whose container has not answered yet)
  assert.ok(pattern, 'the gate greps /health for the state');
  const passes = state => new RegExp(pattern).test(JSON.stringify({state, limits: null}));
  assert.deepEqual(['ready', 'starting', 'no-login', 'login-lost'].map(passes), [true, true, false, false]);
  assert.throws(() => readFileSync(new URL('../../../../workers/ai-broker/transfer/alias.js', import.meta.url)), /ENOENT/);
});

test('run tokens of the repos under both owners are accepted while they move to the jobadabra org (1 Nov 2026), and jobadabra-benchmarks (12 Nov 2026)', () => {
  const four = ['GarryOne/jobadabra', 'GarryOne/jobadabra-web', 'GarryOne/jobadabra-lab', 'jobadabra/jobadabra', 'jobadabra/jobadabra-web', 'jobadabra/jobadabra-lab', 'jobadabra/jobadabra-benchmarks'];  // + benchmarks, 12 Nov 2026 (owner via bm)
  assert.deepEqual(final.vars.REPOSITORY.split(','), four);
  assert.match(source, /env\.REPOSITORY \|\| 'GarryOne\/jobadabra,GarryOne\/jobadabra-web,GarryOne\/jobadabra-lab,jobadabra\/jobadabra,jobadabra\/jobadabra-web,jobadabra\/jobadabra-lab,jobadabra\/jobadabra-benchmarks'/);
});
