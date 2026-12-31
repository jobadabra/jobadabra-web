// The staging copy of the site's config (tools/staging-config.mjs): Always on is on there with its own Hosted data, and nothing of production's data, routes or cron survives (hr 3/6, 5 Nov 2026).
// Why: a fictional test install on staging wrote into production's D1, KV, bucket and queue, because the copy kept every data binding.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {consume} from '../../api/ready-consume.js';
import {readConfig, stagingConfig} from '../../tools/runner-config.mjs';
import {STAGING_DATA, stagingToml} from '../../tools/staging-config.mjs';

const toml = readFileSync(new URL('../../workers/www/wrangler.toml', import.meta.url), 'utf8');
const staging = stagingToml(toml);

test('staging has its own name, no routes, and only the Apply clock', () => {
  assert.match(staging, /^name = "www-staging"/m);
  assert.ok(!/custom_domain/.test(staging) && /^crons = \["\*\/5 \* \* \* \*"\]/m.test(staging) && /^TICK_ONLY = "ready"/m.test(staging));
  assert.ok(!/^TICK_ONLY/m.test(toml), 'production keeps its whole clock');
  assert.match(stagingToml(toml, 'www-other'), /^crons = \[\]/m, 'a copy of another name has no clock');
});

test('the Hosted data is staging\'s own: D1, KV, bucket and queue', () => {
  assert.match(staging, new RegExp(`database_name = "${STAGING_DATA.d1.name}"\\ndatabase_id = "${STAGING_DATA.d1.id}"`));
  assert.ok(staging.includes(`id = "${STAGING_DATA.kv.id}"`));
  assert.ok(staging.includes(`bucket_name = "${STAGING_DATA.hostedBucket}"`) && staging.includes(`queue = "${STAGING_DATA.hostedQueue}"`));
  for (const production of ['61f8d0f7-82c2-4afe-a6e5-508aaaf2cfa0', 'a871d4644b614266b5bfa7f1b5e811c1', 'bucket_name = "hosted-state"', 'queue = "find-jobs-runs"']) assert.ok(!staging.includes(production), `production's ${production} is gone`);
});

test('staging\'s Apply nights go to its own queue and runner, never production\'s', () => {
  assert.ok(staging.includes(`queue = "${STAGING_DATA.readyQueue}"`) && staging.includes(`service = "${STAGING_DATA.readyRunner}"`));
  for (const production of ['queue = "apply-runs"', 'service = "apply-runner"']) assert.ok(!staging.includes(production), `production's ${production} is gone`);
  assert.throws(() => stagingToml(toml.replace('service = "apply-runner"', 'service = "renamed"')), /the Apply runner was not switched/);
});

test('Always on is on in staging and production, and only staging\'s runs call staging back', () => {
  assert.match(staging, /^HOSTED_ALWAYS_ON = "on"/m);
  assert.match(staging, /^HOSTED_SITE = "https:\/\/www-staging\.jobpilotto\.workers\.dev"/m);
  // Why (5 Nov 2026, owner: "let's make it production ready", "go ahead with everything"): the owner's flip; "off" again is the rollback (every hosted route answers 404).
  assert.match(toml, /^HOSTED_ALWAYS_ON = "on"/m, 'production is on since the owner\'s flip (5 Nov 2026)');
  assert.ok(!/^HOSTED_SITE/m.test(toml));
});

test('a config that lost a data binding the copy rewrites fails loudly', () => {
  assert.throws(() => stagingToml(toml.replace('queue = "find-jobs-runs"', 'queue = "renamed"')), /the queue was not switched/);
});

// Why (13 Dec 2026, owner: "Test copy, then one install"): without READY_SITE the staging runner got the real site's address (api/ready-tick.js) and would have called it with a night of staging's.
test('the staging runner can never call the real site: staging names itself, and its runner refuses any other site', async () => {
  assert.match(staging, /^READY_SITE = "https:\/\/www-staging\.jobpilotto\.workers\.dev"/m);
  assert.ok(!/^READY_SITE/m.test(toml));
  assert.throws(() => stagingToml(toml.replace(/^READY_TO_SEND = .*$/m, '')), /the Apply site was not switched/);
  const config = readConfig(readFileSync(new URL('../../workers/ready-runner/wrangler.jsonc', import.meta.url), 'utf8')), only = stagingConfig(config, 'apply').vars.ONLY_SITE;
  assert.equal(only, /^READY_SITE = "(.+)"/m.exec(staging)[1], 'the same address on both sides');
  assert.equal(config.vars?.ONLY_SITE, undefined, 'production has no such limit');
  assert.match(readFileSync(new URL('../../workers/ready-runner/worker.js', import.meta.url), 'utf8'), /consume\(batch, .*env\.ONLY_SITE\)/);
  const started = [], acked = [], runner = night => ({fetch: async () => { started.push(night); return new Response('{}'); }});
  const message = (batch, site) => ({body: {batch, token: 't', site}, ack: () => acked.push(batch)});
  const done = await consume({messages: [message('real', 'https://www.jobadabra.top'), message('none', undefined), message('own', only)]}, runner, {error: () => {}}, only);
  assert.deepEqual([done, started, acked.sort()], [{ok: 1, failed: 2}, ['own'], ['none', 'own', 'real']]);
});

test('no mail can leave staging, its switches for everyone are off, and no bucket is production\'s', () => {
  assert.ok(!/^\[\[send_email|^name = "EMAIL"/m.test(staging) && /^MAIL = "off"/m.test(staging) && /^READY_CLOUD = "off"/m.test(staging) && /^TIMERS = "off"/m.test(staging));
  const buckets = [...staging.matchAll(/^bucket_name = "(.+)"/gm)].map(([, name]) => name);
  assert.ok(buckets.length === 7 && buckets.every(name => name.endsWith('-staging')), buckets.join());
  assert.throws(() => stagingToml(`${toml}\n[[r2_buckets]]\nbinding = "NEW"\nbucket_name = "new-one"\n`), /the buckets was not switched/);
});

test('staging\'s clock starts Apply runs and nothing else, before any mail switch is read', () => {
  const index = readFileSync(new URL('../../workers/www/index.js', import.meta.url), 'utf8'), scheduled = index.slice(index.indexOf('async scheduled('));
  const only = scheduled.indexOf("if (rawEnv.TICK_ONLY === 'ready') { await readyTick(rawEnv); await readySweep(rawEnv); return; }");
  assert.ok(only > 0 && only < scheduled.indexOf('withSwitches(rawEnv)'));
});

test('staging has its own record database and store buckets, never production\'s', () => {
  assert.match(toml, /database_id = "ab7ea449/);
  assert.match(staging, /database_name = "www-store-records-staging"\ndatabase_id = "c87f84ba/);
  assert.doesNotMatch(staging, /ab7ea449|"account-(files|keys)"/);
  for (const bucket of ['account-files-staging', 'account-keys-staging']) assert.match(staging, new RegExp(`bucket_name = "${bucket}"\\njurisdiction = "eu"`));
  assert.doesNotMatch(stagingToml(toml, 'www-other'), /RECORDS|STORE_FILES|STORE_KEYS/);
  assert.match(staging, /^STORE = "off"/m);
});
