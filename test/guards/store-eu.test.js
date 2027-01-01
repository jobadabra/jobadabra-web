// The server store's data stays in the EU (owner, 30 Dec 2026). A Durable Object or bucket made outside cannot be moved, so the first one must be right:
// only shared/store/place.js reaches the Durable Object binding, every store bucket is bound with jurisdiction "eu", and nothing creates one without it.
import assert from 'node:assert/strict';
import {existsSync, readFileSync, readdirSync} from 'node:fs';
import {join, relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {storeOf} from '../../shared/store/place.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const walk = (dir, ending) => (existsSync(dir) ? readdirSync(dir, {withFileTypes: true}).flatMap(e => (e.isDirectory() ? walk(join(dir, e.name), ending) : ending.test(e.name) ? [join(dir, e.name)] : [])) : []);

/** The [[r2_buckets]] blocks of a wrangler config that hold the store's data and are not pinned to the EU. */
const loose = toml => toml.split(/^\[\[/m).filter(block => /^r2_buckets\]\]/.test(block) && /^(binding = "STORE_|bucket_name = "account-)/m.test(block) && !/^jurisdiction = "eu"/m.test(block));
/** Command lines that make one of the store's buckets without saying the EU. */
const looseCreate = text => text.split('\n').filter(line => /r2 bucket create\s+account-/.test(line) && !/(--jurisdiction|-J)[ =]eu\b/.test(line));

test('the database is asked for in the EU', () => {
  const asked = [], env = {ACCOUNT_STORE: {jurisdiction: name => { asked.push(name); return {idFromName: id => id, get: id => ({id})}; }}};
  assert.deepEqual(storeOf(env, 'acc_a'), {id: 'acc_a'});
  assert.deepEqual(asked, ['eu']);
});

test('only place.js reaches the database binding', () => {
  const others = ['shared', 'api', 'admin', 'workers'].flatMap(folder => walk(join(root, folder), /\.js$/))
    .filter(file => /\bACCOUNT_STORE\b/.test(readFileSync(file, 'utf8'))).map(file => relative(root, file));
  assert.deepEqual(others, ['shared/store/place.js']);
});

test('every store bucket is bound and created in the EU', () => {
  for (const file of walk(join(root, 'workers'), /^wrangler.*\.toml$/)) assert.deepEqual(loose(readFileSync(file, 'utf8')), [], relative(root, file));
  for (const file of [...walk(join(root, '.github'), /\.ya?ml$/), ...walk(join(root, 'tools'), /\.(sh|mjs)$/)]) assert.deepEqual(looseCreate(readFileSync(file, 'utf8')), [], relative(root, file));
});

test('the check sees a bucket left loose', () => {
  assert.equal(loose('[[r2_buckets]]\nbinding = "STORE_FILES"\nbucket_name = "account-files"\n').length, 1);
  assert.equal(loose('[[r2_buckets]]\nbinding = "STORE_FILES"\nbucket_name = "account-files"\njurisdiction = "eu"\n').length, 0);
  assert.equal(looseCreate('npx wrangler r2 bucket create account-keys').length, 1);
  assert.equal(looseCreate('npx wrangler r2 bucket create account-keys --jurisdiction eu').length, 0);
});

// The consent records and the sent ledger live in their own EU database (RECORDS). www-stats still holds an old, empty store_consents table: nothing may read either name from there.
test('consent and sent records are reached through RECORDS only', () => {
  const read = file => readFileSync(join(root, file), 'utf8');
  const naming = ['shared', 'api', 'admin', 'workers', 'website'].flatMap(folder => walk(join(root, folder), /\.js$/)).map(file => relative(root, file))
    .filter(file => /\b(store_consents|sent_jobs|send_record|send_names)\b/.test(read(file))).sort();
  assert.deepEqual(naming, ['shared/store/consent.js', 'shared/store/send-record.js', 'shared/store/sent.js']);
  for (const file of naming) assert.doesNotMatch(read(file), /env\.STATS\b/, file);
});
