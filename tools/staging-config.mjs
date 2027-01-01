// Makes workers/www/wrangler.staging.toml from workers/www/wrangler.toml: its own Worker name, no custom domains and no scheduled job but the Apply clock, so a staging deploy never takes traffic or runs the scheduled jobs.
// Usage: node tools/staging-config.mjs [name]  (default www-staging; the URL is https://<name>.jobpilotto.workers.dev).
// Why (5 Nov 2026, hr 3/6): the staging copy used to keep production's data bindings ("staging only gets GET probes"). Always on is tested on staging with a fictional install, which writes (the schedule, the
// profile, the queue), so the Hosted data is staging's own: D1 www-stats-staging, KV www-waitlist-staging, bucket hosted-state-staging, queue find-jobs-runs-staging. Always on is switched on there and its runs
// call staging back (HOSTED_SITE).
// Why (13 Dec 2026, owner: "Test copy, then one install"): staging also runs Apply nights of a made-up person. READY_SITE makes its runner call staging, never the real site; its own clock (TICK_ONLY) starts Apply runs only;
// mail cannot leave (no EMAIL binding, MAIL off); and the four buckets it still shared with production are its own now, so a test app's report or screenshot cannot land beside a real person's.
import {readFileSync, writeFileSync} from 'node:fs';
import {ACCOUNT} from './staging-store-check.mjs';

export const STAGING_DATA = {
  d1: {name: 'www-stats-staging', id: '89319eeb-0413-4f5e-9aaf-291423825d75'},
  records: {name: 'www-store-records-staging', id: 'c87f84ba-85fe-46f4-84b6-2a28d0bf5051'},
  kv: {id: 'd4bcaa1e9f0e4fb0affa897b73c5fecb'},   // www-waitlist-staging
  hostedBucket: 'hosted-state-staging',
  buckets: ['form-reports', 'lab-fills', 'feedback-files', 'scout-memory', 'account-files', 'account-keys'],   // each becomes <name>-staging
  hostedQueue: 'find-jobs-runs-staging',
  readyQueue: 'apply-runs-staging',   // Why (13 Nov 2026, plan cloud-runners 3/3): staging's nights go to its own Apply runner, never production's
  readyRunner: 'apply-runner-staging',
};
const PRODUCTION = {d1Id: '61f8d0f7-82c2-4afe-a6e5-508aaaf2cfa0', recordsId: 'ab7ea449-fae1-4a89-ac8a-16fd5f95d198', kvId: 'a871d4644b614266b5bfa7f1b5e811c1', bucket: 'hosted-state', queue: 'find-jobs-runs', readyQueue: 'apply-runs', readyRunner: 'apply-runner'};

/** The staging copy of wrangler.toml text: own name, no routes, no scheduled job but the Apply clock, no mail, its own data and buckets, Always on on. Throws when production's name, routes, cron or data would survive, or a staging value did not land. */
export function stagingToml(toml, name = 'www-staging', {openStore = false} = {}) {
  toml = toml.replace(/^name = "www"/m, `name = "${name}"`);
  toml = toml.replace(/^routes = \[[\s\S]*?^\]\n/m, '');
  toml = toml.replace(/^crons = \[.*\]/m, 'crons = []');
  // The store's records and two buckets: staging has its own (renamed here and below); any other copy gets none of them.
  if (name !== 'www-staging') toml = toml.replace(/^\[\[r2_buckets\]\]\nbinding = "STORE_\w+"\n(?:[^\[\n].*\n)+/gm, '');
  if (name === 'www-staging') toml = toml.replace(/^database_name = "www-store-records"/m, `database_name = "${STAGING_DATA.records.name}"`).replace(`database_id = "${PRODUCTION.recordsId}"`, `database_id = "${STAGING_DATA.records.id}"`);
  else toml = toml.replace(/^\[\[d1_databases\]\]\nbinding = "RECORDS"\n(?:[^\[\n].*\n)+/m, '');
  if (toml.includes(PRODUCTION.recordsId)) throw new Error('staging config still has production\'s record database');   // the buckets are checked with the others, below
  if (name === 'www-staging') {
    toml = toml.replace(/^database_name = "www-stats"/m, `database_name = "${STAGING_DATA.d1.name}"`)
      .replace(`database_id = "${PRODUCTION.d1Id}"`, `database_id = "${STAGING_DATA.d1.id}"`)
      .replace(`id = "${PRODUCTION.kvId}"`, `id = "${STAGING_DATA.kv.id}"`)
      .replace(`bucket_name = "${PRODUCTION.bucket}"`, `bucket_name = "${STAGING_DATA.hostedBucket}"`)
      .replace(`queue = "${PRODUCTION.queue}"`, `queue = "${STAGING_DATA.hostedQueue}"`)
      .replace(`queue = "${PRODUCTION.readyQueue}"`, `queue = "${STAGING_DATA.readyQueue}"`)
      .replace(`service = "${PRODUCTION.readyRunner}"`, `service = "${STAGING_DATA.readyRunner}"`)
      .replace(/^namespace_id = "41(\d\d)"/gm, 'namespace_id = "42$1"')   // the gate's counters: staging's calls never count against production's
      .replace(/^HOSTED_ALWAYS_ON = "(off|on)"/m, `HOSTED_ALWAYS_ON = "on"\nHOSTED_SITE = "https://${name}.jobpilotto.workers.dev"`);   // Why (5 Nov 2026, hr flip): production is "on" now; matching "off" only dropped HOSTED_SITE, so staging's runs would call production
    const site = `https://${name}.jobpilotto.workers.dev`;
    toml = toml.replace(/^READY_TO_SEND = "(off|on)"/m, `READY_TO_SEND = "on"\nREADY_SITE = "${site}"\nTICK_ONLY = "ready"`)
      .replace(/^(READY_CLOUD|LINKEDIN_CLOUD_TRIAL|TIMERS|MARKETING_MAIL|MAIL) = "(off|on)"/gm, '$1 = "off"')   // READY_CLOUD: staging opens by the same secret list as the real site, so the test proves that list
      .replace(/^\[\[send_email\]\]\nname = "EMAIL"\n/m, '')
      .replace(/^crons = \[\]/m, 'crons = ["*/5 * * * *"]');
    toml = toml.replace(/^STORE = "(off|owner)"/m, 'STORE = "off"');   // staging's store stays shut until its own check turns it on
    for (const bucket of STAGING_DATA.buckets) toml = toml.replace(`bucket_name = "${bucket}"`, `bucket_name = "${bucket}-staging"`);
    // Each rewrite must have landed: a binding the file no longer has in the shape the replace expects would otherwise leave production's data in place without a word.
    for (const [what, landed] of [['D1', toml.includes(`database_id = "${STAGING_DATA.d1.id}"`) && !toml.includes(PRODUCTION.d1Id)], ['KV', toml.includes(`id = "${STAGING_DATA.kv.id}"`) && !toml.includes(PRODUCTION.kvId)],
      ['bucket', toml.includes(`bucket_name = "${STAGING_DATA.hostedBucket}"`)], ['queue', toml.includes(`queue = "${STAGING_DATA.hostedQueue}"`)], ['Apply queue', toml.includes(`queue = "${STAGING_DATA.readyQueue}"`) && !toml.includes(`queue = "${PRODUCTION.readyQueue}"`)],
      ['Apply runner', toml.includes(`service = "${STAGING_DATA.readyRunner}"`) && !toml.includes(`service = "${PRODUCTION.readyRunner}"`)], ['Apply site', toml.includes(`\nREADY_SITE = "${site}"`) && /^TICK_ONLY = "ready"/m.test(toml)],
      ['mail', !/^\[\[send_email/m.test(toml) && /^MAIL = "off"/m.test(toml)], ['buckets', [...toml.matchAll(/^bucket_name = "(.+)"/gm)].every(([, bucket]) => bucket.endsWith('-staging'))],
      ['switch', /^HOSTED_ALWAYS_ON = "on"/m.test(toml) && toml.includes(`HOSTED_SITE = "https://${name}.jobpilotto.workers.dev"`)]]) if (!landed) throw new Error(`staging config: the ${what} was not switched to staging's own`);
  }
  // Only for the EU check (tools/staging-store-check.mjs): the store opens for its made-up account, on staging's own databases and buckets.
  if (openStore) {
    if (name !== 'www-staging') throw new Error('staging config: the store opens on www-staging only');
    toml = toml.replace(/^STORE_OWNER_ACCOUNT = .*\n/m, '').replace(/^STORE = "\w+"/m, `STORE = "owner"\nSTORE_OWNER_ACCOUNT = "${ACCOUNT}"\nSTORE_SAYS_WHERE = "yes"`).replace(/^STORE_SECRETS_SAVED = "\w+"/m, 'STORE_SECRETS_SAVED = "yes"');
    if (!/^STORE = "owner"/m.test(toml) || !/^STORE_SECRETS_SAVED = "yes"/m.test(toml)) throw new Error('staging config: the store was not opened');
  }
  if (/custom_domain/.test(toml) || !new RegExp(`^name = "${name}"`, 'm').test(toml) || toml.match(/^crons = \[[^\]]*\]/m)?.[0] !== (name === 'www-staging' ? 'crons = ["*/5 * * * *"]' : 'crons = []')) throw new Error('staging config still has production routes, cron or name');
  return toml;
}

const OPENED = 3;   // what a closed version (0) is opened as on staging; an open one is left as it is

/** shared/store/consent.js with the store's words open, so the check can say yes. Changes the staging checkout only, which is thrown away. */
export function openWords(source) {
  const line = /(export const VERSIONS = \{store: )(\d+)/;
  if (!line.test(source)) throw new Error('staging config: the consent versions were not found');
  return source.replace(line, (_, before, was) => `${before}${was === '0' ? OPENED : was}`);
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file://').href) {
  const openStore = process.argv.includes('--open-store');
  const name = process.argv.slice(2).find(one => !one.startsWith('--')) || 'www-staging';
  const toml = stagingToml(readFileSync('workers/www/wrangler.toml', 'utf8'), name, {openStore});
  if (openStore) writeFileSync('shared/store/consent.js', openWords(readFileSync('shared/store/consent.js', 'utf8')));
  writeFileSync('workers/www/wrangler.staging.toml', `# GENERATED by tools/staging-config.mjs: a staging copy of wrangler.toml, never committed.\n${toml}`);
  console.log(`staging config: ${name}`);
}
