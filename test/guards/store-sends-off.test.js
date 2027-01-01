// Guard: money and privacy — STORE_SENDS turned "on" could send one application twice: Sends made while it was off are in no claim (api/ready-handover.js handoverOn).
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {test} from 'node:test';

const folder = new URL('../../workers/www/', import.meta.url);

test('the account\'s copy takes no part in Sends, in no Worker config', () => {
  const configs = readdirSync(folder).filter(name => /^wrangler.*\.toml$/.test(name)).map(name => readFileSync(new URL(name, folder), 'utf8'));
  const set = configs.flatMap(toml => [...toml.matchAll(/^\s*STORE_SENDS\s*=\s*(.*)$/gm)].map(found => found[1].trim()));
  assert.deepEqual(set, ['"off"']);
});
