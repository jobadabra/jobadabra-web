// shared/shape.js checks the shapes of the endpoint list. A word it does not know would leave a shape unchecked without a sound, and a wrong verdict would turn a person away once the gate refuses.
// shape-suite.json: cases copied from the official JSON-Schema-Test-Suite (github.com/json-schema-org/JSON-Schema-Test-Suite, MIT), only those that use our words.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {misfit, WORDS} from '../../../shared/shape.js';
import {ROWS} from '../../../admin/api-list/index.js';

test('the official cases for our words get the official verdict', () => {
  const groups = JSON.parse(readFileSync(new URL('./shape-suite.json', import.meta.url), 'utf8'));
  assert.ok(groups.length >= 15);
  for (const {from, schema, tests} of groups) for (const [value, valid] of tests) assert.equal(misfit(schema, value) === null, valid, `${from}: ${JSON.stringify(value)}`);
});

// const and enum compare plain values only: an object or list there would never fit.
const unknown = shape => typeof shape !== 'object' || shape === null ? [] : [...Object.keys(shape).filter(word => !WORDS.includes(word)),
  ...(typeof shape.items === 'boolean' ? ['a yes/no items'] : []),
  ...[shape.const, ...(shape.enum || [])].filter(value => value !== null && typeof value === 'object').map(() => 'an object in const or enum'),
  ...[...Object.values(shape.properties || {}), shape.items, shape.additionalProperties, ...(shape.anyOf || [])].flatMap(unknown)];

test('no shape of the list uses a word the checker does not know, and each is for a method of its row', () => {
  for (const one of ROWS.filter(row => row.shape)) for (const [method, {in: takes, out, ...more}] of Object.entries(one.shape)) {
    assert.ok(one.methods.includes(method) && !Object.keys(more).length, `${method} ${one.path}`);
    assert.deepEqual([...unknown(takes), ...unknown(out)], [], `${method} ${one.path}`);
  }
});

// Lower it as rows get their shapes; a new row comes with its shape.
const NOT_DESCRIBED = 210;
test('the number of rows not described yet only falls', () => {
  const left = ROWS.filter(one => one.methods.some(method => !one.shape?.[method])).length;
  assert.ok(left <= NOT_DESCRIBED, `${left} rows have no shape, ${NOT_DESCRIBED} is the most`);
});

test('a map\'s keys never show in the place named', () => {
  const locks = {type: 'object', properties: {locks: {type: 'object', additionalProperties: {type: 'string'}}}};
  assert.equal(misfit(locks, {locks: {'a-phone-id': 1}}), 'locks.*');
});
