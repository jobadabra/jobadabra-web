// The one try of putting an account's database back (admin/store-put-back.js) against Cloudflare's real restore, which does not run locally. Staging only, made-up account and jobs.
// Run by Release · Website staging with "put_back_check" ticked, after the deploy. It makes a throwaway owner key for the run and deletes it after; it refuses to run where one is already set.
// Guard: test/tooling/staging-put-back-check.test.js.
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {randomBytes, randomUUID} from 'node:crypto';
import {ACCOUNT, SITE} from './staging-store-check.mjs';

const KEYS = ['STATS_KEY', 'STATS_API_KEY'];

/** `send(path, init)` answers like fetch; `sql(command)` runs on staging's own D1; `wait(seconds)`; `key`: the throwaway owner key. -> the lines of the report. */
export async function check({send, sql, wait, key, words = 3}) {
  const install = randomUUID(), lines = [];
  const ask = async (path, method, body, headers = {}) => {
    const answer = await send(path, {method, headers: {'content-type': 'application/json', ...headers}, ...(body ? {body: JSON.stringify(body)} : {})});
    return {status: answer.status, ...await answer.json().catch(() => ({}))};
  };
  const {token} = await ask('/api/install-token', 'POST', {install, purpose: 'ai'});
  assert.ok(token, 'no sign-in token');
  const proof = {'x-api-key': `JPF1.${install}.${token}`, 'x-device-secret': randomBytes(32).toString('hex'), 'x-store-writer': randomBytes(16).toString('hex'), 'x-store-writer-secret': randomBytes(32).toString('hex')};
  const store = (path, method, body) => ask(path, method, body, proof);
  assert.equal((await store('/api/install-proof', 'POST')).status, 200, 'the computer was not registered');
  await sql(`INSERT OR IGNORE INTO pro_accounts (id, email_hash, email, created_at, plan) VALUES ('${ACCOUNT}', 'staging-store-check', 'store-check@example.com', 'staging', 'pro');`
    + ` INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES ('${install}', '${ACCOUNT}', 'staging', 'staging')`);
  const forget = () => store('/api/store/consent', 'DELETE', {kind: 'store'});
  const job = name => ({opId: `putback-${name}-0001`, table: 'matches', urlKey: `https://jobs.example/${name}`, base: 0, set: {url: `https://jobs.example/${name}`, title: `Made-up ${name}`, company: 'Example', status: 'Open'}});
  const jobs = async () => { const got = await store('/api/store/sync', 'POST', {}); assert.equal(got.status, 200, `no answer: ${got.status} ${got.error}`); return {id: got.store, titles: got.changes.filter(one => one.table === 'matches' && !one.deleted).map(one => one.data.title).sort()}; };
  const push = async name => assert.equal((await store('/api/store/sync', 'POST', {ops: [job(name)]})).results?.[0]?.status, 'ok', `job ${name} was not kept`);
  const putBack = body => ask('/admin/store/put-back', 'POST', {account: ACCOUNT, ...body}, {Authorization: `Bearer ${key}`});
  try {
    assert.equal((await store('/api/store/consent', 'PUT', {kind: 'store', version: words})).status, 200, 'the yes was not recorded');
    await push('first');
    await wait(60);
    const moment = new Date().toISOString(), before = await jobs();
    await wait(60);
    await push('second');
    lines.push(`Made: job "first", then the moment ${moment}, then job "second".`);
    const done = await putBack({at: moment});
    assert.equal(done.status, 200, `put-back refused: ${done.status} ${done.why || done.error}`);
    const after = await jobs();
    assert.deepEqual(after.titles, ['Made-up first'], 'the database is not as it was at that moment');
    assert.notEqual(after.id, before.id, 'the store kept its id');
    lines.push('Put back: only job "first" is there, under a new store id.');
    assert.equal((await putBack({undo: done.undo})).status, 200, 'the undo was refused');
    assert.deepEqual((await jobs()).titles, ['Made-up first', 'Made-up second'], 'the undo did not bring the second job back');
    lines.push('Undone: both jobs are there again.');
  } finally {
    const left = await forget().then(answer => answer.status, error => error.message);
    if (left !== 200) console.error(`the staging store of ${ACCOUNT} was not removed (${left}): run the check again`);
    await sql(`DELETE FROM pro_devices WHERE account = '${ACCOUNT}'; DELETE FROM pro_accounts WHERE id = '${ACCOUNT}'; DELETE FROM install_proof WHERE install = '${install}'`);
  }
  return lines;
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file://').href) {
  const config = ['--config', 'wrangler.staging.toml'];
  const wrangler = args => execFileSync('npx', ['--yes', 'wrangler@4', ...args], {cwd: 'workers/www', encoding: 'utf8'});
  const held = JSON.parse(wrangler(['secret', 'list', ...config, '--format', 'json'])).map(one => one.name).filter(name => KEYS.includes(name));
  assert.deepEqual(held, [], `staging already has ${held.join(', ')}: not overwritten, so the try did not run`);
  const key = randomBytes(32).toString('hex');
  const secret = (verb, name, input) => assert.equal(spawnSync('npx', ['--yes', 'wrangler@4', 'secret', verb, name, ...config], {cwd: 'workers/www', input, encoding: 'utf8'}).status, 0, `secret ${verb} ${name} failed`);
  try {
    secret('put', 'STATS_KEY', randomBytes(32).toString('hex'));
    secret('put', 'STATS_API_KEY', key);
    const wait = seconds => new Promise(done => setTimeout(done, seconds * 1000));
    await wait(20);   // a new secret takes a moment to reach the Worker
    const lines = await check({send: (path, init) => fetch(`${SITE}${path}`, init), sql: command => wrangler(['d1', 'execute', 'www-stats-staging', '--remote', ...config, '--command', command]), wait, key});
    console.log(lines.join('\n'));
  } finally {
    for (const name of KEYS) secret('delete', name, 'y\n');
  }
}
