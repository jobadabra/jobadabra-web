// Focus from the account's records names an employer by its real name, and a list that cannot be read leaves the stored names.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {phoneFocus} from '../../../shared/store/phone-focus.js';
import {shownNames} from '../../../shared/store/shown-names.js';

const url = 'https://jobs.smartrecruiters.com/Acme/1';
const db = {prepare: () => ({bind: () => ({all: async () => ({results: [{ats: 'smartrecruiters', slug: 'Acme', body: JSON.stringify({company: 'Acme', name: 'Acme Labs'})}]})})})};
const store = {get: async () => null, rows: query => (/applications/.test(query) ? [{id: 'a1'}] : []), unseal: async () => ({url, company: 'Acme', title: 'Engineer', stage: 'Interview', next_interview: '2027-01-03T10:00:00Z'})};

test('a Focus row about the job names the employer', async () => {
  const {items} = await phoneFocus(store, {now: Date.parse('2027-01-02T10:00:00Z')}, db);
  assert.ok(items.length > 0);
  assert.deepEqual([...new Set(items.map(one => one.company))], ['Acme Labs']);
});

test('the stored names stay when the list cannot be read', async () => {
  const shown = await shownNames({prepare: () => { throw new Error('down'); }}, [{company: 'Acme', url}]);
  assert.equal(shown('Acme', url), 'Acme');
});
