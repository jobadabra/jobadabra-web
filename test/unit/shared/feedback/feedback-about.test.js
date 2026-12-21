// Where a feedback was sent from (shared/feedback-about.js): fixed codes and an attempt id only, stored with it and drawn in the inbox row; an older app's feedback stays as it was.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {feedback} from '../../../../api/feedback.js';
import {feedbackList} from '../../../../shared/feedback.js';
import {CHIPS, PLACES, aboutLabels, cleanAbout} from '../../../../shared/feedback-about.js';
import {d1} from './feedback-kit.js';

const send = (env, more) => feedback(new Request('https://x/api/feedback', {method: 'POST', body: JSON.stringify({text: 'It is stuck', install: 'install-aaaa', version: '0.9.81', platform: 'darwin', ...more})}), env, async () => new Response('{}'));

test('about, attempt and chips are stored and named in the row; an older app sends none', async () => {
  const env = {STATS: d1()};
  assert.equal((await send(env, {about: 'application', attempt: 'aaaa1111', chips: ['stuck', 'what-next']})).status, 200);
  assert.equal((await send(env, {})).status, 200);
  const rows = await feedbackList(env.STATS);
  const told = rows.find(row => row.about), old = rows.find(row => !row.about);
  assert.deepEqual([told.about, told.attempt, told.chips], ['application', 'aaaa1111', 'stuck,what-next']);
  assert.deepEqual(told.place, ['📍 About an application', '“It is stuck”', "“I don't know what to do next”", 'attempt aaaa1111']);
  assert.deepEqual([old.attempt, old.chips, old.place], ['', '', []]);
});

test('a sentence, an address, a path or an unknown chip is left out; at most four chips, each once', () => {
  const none = {about: '', attempt: '', chips: ''};
  for (const bad of ['My search at Example', 'alex@example.com', '/Users/alex', {}, 7, null]) assert.deepEqual(cleanAbout({about: bad, attempt: bad, chips: [bad, 'constructor']}), none, String(bad));
  assert.deepEqual(cleanAbout({chips: 'stuck'}), none);
  assert.equal(cleanAbout({chips: ['stuck', 'stuck', ...Object.keys(CHIPS)]}).chips.split(',').length, 4);
});

test('a reason picked at a place is a feedback without words; a place alone, a reason alone or an unknown reason still needs words', async () => {
  const env = {STATS: d1()};
  assert.equal((await send(env, {text: '', about: 'search-few', chips: ['wrong-places', 'wrong-roles']})).status, 200);
  assert.equal((await feedbackList(env.STATS))[0].text, 'Wrong places · Wrong roles');
  for (const more of [{about: 'search-few'}, {chips: ['stuck']}, {about: 'search-few', chips: ['nonsense']}]) assert.equal((await send(env, {text: ' ', ...more})).status, 400, JSON.stringify(more));
});

test('a check and an app page are named too', () => {
  assert.deepEqual(aboutLabels({about: 'kept-missing'}), ['📍 About "A filled form was not kept"']);
  assert.deepEqual(aboutLabels({about: 'jobs'}), ['📍 About the page jobs']);
  for (const about of Object.keys(PLACES)) assert.equal(aboutLabels({about}).length, 1);
});

// Why (21 Dec 2026, owner on the report window: "the options here dont' make too much sense for the user"): a search report now offers what a person notices; older apps still send the first four.
test('the three reasons a search report offers are kept, beside the older four', () => {
  assert.equal(cleanAbout({chips: ['too-few', 'not-fit', 'missing-job']}).chips, 'too-few,not-fit,missing-job');
  assert.equal(cleanAbout({chips: ['wrong-places', 'board-has-more']}).chips, 'wrong-places,board-has-more');
});

test('a report from a connection that did not connect is named', () => {
  assert.deepEqual(aboutLabels({about: 'connect'}), ['📍 About a connection that did not connect']);
});
