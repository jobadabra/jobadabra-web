// openapi.json is what a reader trusts for what goes in and comes out: it must hold every listed address, say which are not described, and carry nothing about protection or limits.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openapi, view} from '../../../admin/openapi.js';
import {ROWS} from '../../../admin/api-list/index.js';
import {misfit} from '../../../shared/shape.js';

const doc = openapi();
const operations = Object.entries(doc.paths).flatMap(([path, at]) => Object.entries(at).filter(([method]) => method !== 'parameters').map(([method, one]) => ({path, method: method.toUpperCase(), one})));

test('it has the shape its own row says', () => {
  assert.equal(misfit(ROWS.find(one => one.path === '/admin/operations/endpoints/openapi.json').shape.GET.out, doc), null);
});

test('every method of every listed address is in it, each with its path parameters', () => {
  for (const row of ROWS.filter(one => one.path.startsWith('/'))) for (const method of row.methods) {
    const found = doc.paths[row.path]?.[method.toLowerCase()];
    assert.ok(found, `${method} ${row.path}`);
    assert.equal(found['x-described'], !!row.shape?.[method], `${method} ${row.path}`);
  }
  for (const [path, at] of Object.entries(doc.paths)) assert.equal((at.parameters || []).length, (path.match(/\{/g) || []).length, path);
});

test('a described method carries its shapes; an undescribed one says so', () => {
  const link = doc.paths['/api/app/phone/link'].post;
  assert.deepEqual(link.requestBody.content['application/json'].schema.required, ['agreed']);
  assert.ok(link.responses[200].content['application/json'].schema.properties.link);
  for (const {path, method, one} of operations.filter(entry => !entry.one['x-described'])) assert.match(one.description, /Not described yet/, `${method} ${path}`);
});

test('nothing about protection or limits, and only the owner gets it', async () => {
  assert.equal(doc.security, undefined);
  assert.equal(doc.components, undefined);
  for (const {one} of operations) assert.deepEqual(Object.keys(one).filter(key => !['tags', 'summary', 'description', 'requestBody', 'responses', 'x-described'].includes(key)), []);
  assert.equal((await view(new Request('https://x/admin/operations/endpoints/openapi.json'), {STATS_KEY: 'k'})).status, 404);
});

test('each method has its own sentence, and no tag is empty', () => {
  for (const [path, at] of Object.entries(doc.paths)) {
    const said = Object.entries(at).filter(([method]) => method !== 'parameters').map(([, one]) => one.summary);
    assert.equal(new Set(said).size, said.length, `${path}: give the row one sentence per method`);
  }
  for (const row of ROWS.filter(one => one.each)) assert.deepEqual(Object.keys(row.each).sort(), [...row.methods].sort(), row.path);
  const used = new Set(operations.flatMap(({one}) => one.tags));
  assert.deepEqual(doc.tags.map(tag => tag.name).filter(name => !used.has(name)), []);
});
