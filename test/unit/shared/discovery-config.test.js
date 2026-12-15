// shared/discovery-config.js: the feature-discovery settings the owner tunes on /admin/growth/pop-ups, served in the aliases pack.
// Run: tools/site-run.sh node --test test/unit/shared/discovery-config.test.js
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DEFAULTS, FEATURES, cleanConfig, discoveryConfig, saveConfig} from '../../../shared/discovery-config.js';

const kv = () => { const m = new Map(); return {m, get: async k => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }}; };

test('only known features, each once; a missing one goes last; numbers outside the limits are refused', () => {
  const got = cleanConfig({...DEFAULTS, order: ['gmail', 'gmail', 'made-up', 'linkedin'], off: ['always_on', 'nope']});
  assert.deepEqual(got.order, ['gmail', 'linkedin', ...FEATURES.filter(name => !['gmail', 'linkedin'].includes(name))]);
  assert.deepEqual(got.off, ['always_on']);
  for (const bad of [{dailyCap: 9}, {useMinutes: 1}, {againDays: 0}, {maxAsks: 1.5}, {version: 0}]) assert.equal(cleanConfig({...DEFAULTS, ...bad}), null, JSON.stringify(bad));
  assert.equal(cleanConfig('{"version": 2}'), null);
});

test('the built-in values until the owner saves; each save is the next version', async () => {
  const env = {WAITLIST: kv()};
  assert.deepEqual(await discoveryConfig(env), DEFAULTS);
  assert.equal((await saveConfig(env, {useMinutes: 90})).config.version, 2);
  const now = await discoveryConfig(env);
  assert.deepEqual([now.version, now.useMinutes, now.againDays], [2, 90, 14]);
  assert.equal((await saveConfig(env, {maxAsks: 99})).ok, false, 'refused, the old version stays');
  assert.equal((await discoveryConfig(env)).version, 2);
  env.WAITLIST.m.set('discovery-config', '{not json');
  assert.deepEqual(await discoveryConfig(env), DEFAULTS, 'unreadable: the built-in values');
});
