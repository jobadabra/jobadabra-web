// The served employer index cuts long names and places between characters, never inside an emoji (#4534).
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {clean} from '../../../api/employers.js';

const whole = text => !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(text);

test('a long name or place is cut between characters, never inside an emoji (a half emoji dropped the whole index in the app)', () => {
  const company = `${'a'.repeat(119)}🍕 Pizza`, place = `${'b'.repeat(59)}🏔 Zermatt`;   // the 120th and 60th UTF-16 units are each the first half of an emoji
  const [row] = clean([{company, ats: 'lever', slug: 'pizza', places: [place]}]);
  assert.ok(whole(row.company) && whole(row.places[0]), JSON.stringify(row));
  assert.equal(row.company, 'a'.repeat(119));
  assert.equal(row.places[0], 'b'.repeat(59));
});

test('a short name with emoji is kept whole', () => {
  const [row] = clean([{company: 'Café 🍕', ats: 'lever', slug: 'cafe', places: ['Zürich 🏔']}]);
  assert.deepEqual([row.company, row.places[0]], ['Café 🍕', 'Zürich 🏔']);
});

// Made up: the real name beside the address name (the scout adds it; apps from before it read `company` unchanged).
test('a real name is kept beside company, never in place of it', () => {
  const [named, same] = clean([{company: 'AcmeSysteme', name: 'Acme IT Systeme', ats: 'lever', slug: 'a'}, {company: 'Beta', name: 'Beta', ats: 'lever', slug: 'b'}]);
  assert.deepEqual([named.company, named.name], ['AcmeSysteme', 'Acme IT Systeme']);
  assert.equal('name' in same, false);
});

test('a long company name is not repeated as its own real name', () => {
  const long = 'A'.repeat(200);
  assert.equal('name' in clean([{company: long, name: long, ats: 'lever', slug: 'a'}])[0], false);
});
