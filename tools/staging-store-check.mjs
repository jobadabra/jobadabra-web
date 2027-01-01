// The EU check of the server store, on staging only (spec "The EU check"): one store with a made-up job is created, the running object says where it is, it is deleted, and a new one comes up empty.
// Run by Release · Website staging with "store_check" ticked, after the deploy. It signs in as a made-up computer of a made-up account, and removes that account's rows afterwards.
// Guard: test/tooling/staging-store-check.test.js.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomBytes, randomUUID} from 'node:crypto';

export const ACCOUNT = 'acc_staging_store_check';
export const SITE = 'https://www-staging.jobpilotto.workers.dev';

/** `send(path, init)` answers like fetch; `sql(command)` runs on staging's own D1. -> the lines of the report; throws at the first thing that is not so. */
export async function check({send, sql, words = 3}) {
  const install = randomUUID(), secret = randomBytes(32).toString('hex'), lines = [];
  const ask = async (path, method, body, headers = {}) => {
    const answer = await send(path, {method, headers: {'content-type': 'application/json', ...headers}, ...(body ? {body: JSON.stringify(body)} : {})});
    return {status: answer.status, ...await answer.json().catch(() => ({}))};
  };
  const {token} = await ask('/api/install-token', 'POST', {install, purpose: 'ai'});
  assert.ok(token, 'no sign-in token');
  const proof = {'x-api-key': `JPF1.${install}.${token}`, 'x-device-secret': secret, 'x-store-writer': randomBytes(16).toString('hex'), 'x-store-writer-secret': randomBytes(32).toString('hex')};
  const store = (path, method, body) => ask(path, method, body, proof);
  assert.equal((await store('/api/install-proof', 'POST')).status, 200, 'the computer was not registered');
  const made = `INSERT OR IGNORE INTO pro_accounts (id, email_hash, email, created_at, plan) VALUES ('${ACCOUNT}', 'staging-store-check', 'store-check@example.com', 'staging', 'pro');`
    + ` INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES ('${install}', '${ACCOUNT}', 'staging', 'staging')`;
  await sql(made);
  const yes = () => store('/api/store/consent', 'PUT', {kind: 'store', version: words});
  const forget = () => store('/api/store/consent', 'DELETE', {kind: 'store'});
  const job = {opId: 'check-000001', table: 'matches', urlKey: 'https://jobs.example/store-check', base: 0, set: {url: 'https://jobs.example/store-check', title: 'Made-up role', company: 'Example', status: 'Open'}};
  try {
    assert.equal((await yes()).status, 200, 'the yes was not recorded');
    const first = await store('/api/store/sync', 'POST', {ops: [job]});
    assert.equal(first.status, 200, `no store: ${first.status} ${first.error}`);
    assert.equal(first.results[0].status, 'ok', 'the made-up job was not kept');
    assert.ok(first.where, 'the runtime reported no jurisdiction for the running object: nothing is proved, whether or not it is in the EU');
    assert.equal(first.where, 'eu', `the running object is not in the EU: it reports "${first.where}"`);
    lines.push('Made: one store with one made-up job.', `Where: the running object reports jurisdiction "${first.where}".`);
    assert.equal((await forget()).status, 200, 'the store was not deleted');
    assert.equal((await store('/api/store/sync', 'POST', {})).error, 'no consent', 'a deleted store still answered');
    assert.equal((await yes()).status, 200);
    const again = await store('/api/store/sync', 'POST', {});
    assert.equal(again.status, 200);
    assert.notEqual(again.store, first.store, 'the old store is still there');
    assert.deepEqual(again.changes.filter(one => one.table === 'matches'), [], 'the made-up job is still there');
    lines.push('Deleted: the yes was taken back and the store no longer answered.', 'Gone: the next store has a new id and no job in it.');
  } finally {
    const left = await forget().then(answer => answer.status, error => error.message);   // a store that could not be removed is said, not hidden
    if (left !== 200) console.error(`the staging store of ${ACCOUNT} was not removed (${left}): run the check again`);
    await sql(`DELETE FROM pro_devices WHERE account = '${ACCOUNT}'; DELETE FROM pro_accounts WHERE id = '${ACCOUNT}'; DELETE FROM install_proof WHERE install = '${install}'`);
  }
  return lines;
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file://').href) {
  const wrangler = args => execFileSync('npx', ['--yes', 'wrangler@4', ...args], {cwd: 'workers/www', encoding: 'utf8'});
  const lines = await check({send: (path, init) => fetch(`${SITE}${path}`, init), sql: command => wrangler(['d1', 'execute', 'www-stats-staging', '--remote', '--config', 'wrangler.staging.toml', '--command', command])});
  const buckets = wrangler(['r2', 'bucket', 'list', '--jurisdiction', 'eu']);
  for (const name of ['account-files-staging', 'account-keys-staging']) assert.ok(buckets.includes(name), `${name} is not an EU bucket`);
  console.log([...lines, 'Buckets: account-files-staging and account-keys-staging are listed in the EU.'].join('\n'));
}
