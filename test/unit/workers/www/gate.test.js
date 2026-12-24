// workers/www/gate.js records what it would refuse and nothing else. A false "would refuse" today is a person turned away once it refuses; a gate that throws would break every request.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {judge, limiterOf, refusalOf, rowOf, watch} from '../../../../workers/www/gate.js';
import {CLASSES, ROWS} from '../../../../admin/api-list/index.js';
import {stagingToml} from '../../../../tools/staging-config.mjs';

const ask = (path, method = 'GET', headers = {}) => new Request(`https://www.jobadabra.top${path}`, {method, headers});
const full = {limit: async () => ({success: false})}, free = {limit: async () => ({success: true})};

test('every address of the list finds its own row', () => {
  for (const one of ROWS.filter(row => row.path.startsWith('/'))) {
    const found = rowOf(one.methods[0], one.path.replace(/\{\w+\}/g, 'x1'));
    assert.ok(found && found.cls === one.cls, `${one.methods[0]} ${one.path} finds ${found?.path} (${found?.cls})`);
  }
  assert.equal(rowOf('PUT', '/api/index').cls, 'ci', 'the method picks between two audiences of one address');
});

test('a public address needs no key; another kind of caller with none is recorded', async () => {
  assert.equal(await judge(ask('/api/coverage'), {}), null);
  assert.deepEqual((await judge(ask('/api/account/email'), {})).would, ['no-key']);
  assert.deepEqual((await judge(ask('/api/account/email', 'GET', {'x-api-key': 'JPF1.made.up'}), {})).would, ['bad-key']);
  assert.equal(await judge(ask('/api/signals', 'GET', {authorization: 'Bearer x'}), {}), null);
  assert.equal(await judge(ask('/pricing'), {}), null, 'a page of the website is not an address of the list');
  assert.deepEqual((await judge(ask('/api/nothing-here'), {})).would, ['no-row']);
});

test('the limit counts by the network address, never by what the caller says it is', async () => {
  const keys = [], env = {GATE_PUBLIC: {limit: async ({key}) => { keys.push(key); return {success: false}; }}};
  const found = await judge(ask('/api/coverage?install=someone', 'GET', {'cf-connecting-ip': '203.0.113.7', 'x-install-id': 'chosen'}), env);
  assert.deepEqual([found.would, keys], [['over'], ['203.0.113.7']]);
  assert.equal(await judge(ask('/api/coverage', 'GET', {'cf-connecting-ip': '203.0.113.7'}), {GATE_PUBLIC: free}), null);
});

test('a record names the address and the class, never a header value; a failing check lets the request be', async () => {
  const lines = [];
  await watch(ask('/api/account/email', 'GET', {'x-api-key': 'JPF1.secret-value.abc', 'cf-connecting-ip': '203.0.113.7'}), {GATE_APP: full}, line => lines.push(line));
  assert.equal(lines.length, 1);
  assert.doesNotMatch(lines[0], /secret-value|203\.0\.113/);
  await watch(ask('/api/coverage', 'GET', {'cf-connecting-ip': '203.0.113.7'}), {GATE_PUBLIC: {limit: async () => { throw new Error('down'); }}}, line => lines.push(line));
  assert.match(lines[1], /"failed":"Error"/);
});

test('every class has its own counter, and staging does not share production\'s', () => {
  const toml = readFileSync(new URL('../../../../workers/www/wrangler.toml', import.meta.url), 'utf8');
  const ids = text => [...text.matchAll(/name = "(GATE_\w+)"\nnamespace_id = "(\d+)"/g)].map(([, name, id]) => [name, id]);
  assert.deepEqual(ids(toml).map(([name]) => name).sort(), Object.keys(CLASSES).map(limiterOf).sort());
  const both = [...ids(toml), ...ids(stagingToml(toml))].map(([, id]) => id);
  assert.equal(new Set(both).size, both.length);
});

test('a body that does not fit the row is recorded by field name only, and the handler still reads it', async () => {
  const send = body => new Request('https://www.jobadabra.top/api/phone/ask', {method: 'POST', headers: {'content-length': String(body.length), authorization: 'x'}, body});
  const request = send(JSON.stringify({link: 'private-value', pledge: 7}));
  const found = judge(request, {});
  assert.equal(await request.text(), JSON.stringify({link: 'private-value', pledge: 7}), 'read while the gate reads too');
  assert.deepEqual([(await found).would, (await found).field], [['shape'], 'pledge']);
  assert.equal(await judge(send(JSON.stringify({link: 'a', pledge: 'b'})), {}), null);
  assert.equal((await judge(send('not json'), {})).field, '');
});

test('the router reaches every check through this one file', () => {
  const router = readFileSync(new URL('../../../../workers/www/index.js', import.meta.url), 'utf8');
  assert.doesNotMatch(router, /proof-gate/);
  assert.match(router, /await refusalOf\(request, env\)/);
  assert.equal(typeof refusalOf, 'function');
});
