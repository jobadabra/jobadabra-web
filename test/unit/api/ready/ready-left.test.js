// Guard: privacy — without it an answer, an address or a phone number could be kept with a job's counts, or a question's text could outlive its 30 days or "Delete everything".
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ready, start, sweep} from '../../../../api/ready.js';
import {erase} from '../../../../api/ready-erase.js';
import {textsOf} from '../../../../api/ready-left.js';
import {tokenFor} from '../../../../shared/guard.js';
import {world} from './ready-world.js';

const now = new Date('2026-12-14T06:00:00Z'), days = n => new Date(now.getTime() + n * 86400000);
const post = (e, name, headers, body) => ready(new Request(`https://x/api/ready/${name}`, {method: 'POST', headers, body: JSON.stringify(body)}), e, now).then(async answer => ({status: answer.status, body: await answer.json()}));
const kept = e => e.STATS.db.prepare('SELECT job, texts FROM ready_left ORDER BY job').all().map(row => [row.job, JSON.parse(row.texts)]);

async function filled(empties) {
  const e = await world(['member-a']), key = {'x-api-key': `JPF1.member-a.${await tokenFor('member-a', {STATS_SALT: 'salt'}, 'ai')}`};
  const {body: {batch}} = await post(e, 'batch', key, {night: '2026-12-14', run: '2026-12-14T08:00', contact: {name: 'Alex Example'}, jobs: empties.map((_, i) => ({id: `j${i}`, url: `https://jobs.example.com/acme${i}/1`, title: 'Nurse', company: 'Acme', kit: {}, letter: '', cv: 'JVBERi0='}))});
  const night = {authorization: `Bearer ${await start(e, batch, now)}`};
  for (const [i, empty] of empties.entries()) assert.equal((await post(e, 'result', night, {job: `j${i}`, state: 'partial', filled: 11, left: 1, humanCheck: false, wall: '', ms: 1000, costMicro: 1, empty})).status, 200);
  return e;
}

test('only short texts are taken, each once, with what could name the person cut out', () => {
  assert.deepEqual(textsOf(['Do you hold any directorships?', 'Do you hold any  directorships?', 7, null, {value: 'my answer'}, '']), ['Do you hold any directorships?']);
  assert.deepEqual(textsOf(['Is alex@example.com right?', 'Is +41 79 555 01 02 your number?', 'Have you read https://x.test/u/alex ?']), ['Is … right?', 'Is … your number?', 'Have you read … ?']);
  assert.deepEqual(textsOf(['Do you have 5 years with ISO 27001?']), ['Do you have 5 years with ISO 27001?'], 'ordinary numbers stay');
  assert.equal(textsOf(Array.from({length: 50}, (_, i) => `Question ${i}`)).length, 12);
  assert.equal(textsOf(['x'.repeat(900)])[0].length, 200);
  for (const wrong of [undefined, null, 'text', {a: 1}]) assert.deepEqual(textsOf(wrong), []);
});

test('a result keeps its empty questions beside the counts; an app that sends none still counts', async () => {
  const e = await filled([['Do you hold any directorships?'], undefined]);
  assert.deepEqual(kept(e), [['j0', ['Do you hold any directorships?']]]);
  assert.equal(e.STATS.db.prepare("SELECT COUNT(*) AS n FROM ready_jobs WHERE state = 'partial' AND left_empty = 1").get().n, 2);
});

test('they go after 30 days, not before', async () => {
  const e = await filled([['Question']]);
  await sweep(e, days(29)); assert.equal(kept(e).length, 1);
  await sweep(e, days(31)); assert.equal(kept(e).length, 0);
});

test('"Delete everything" takes them at once, also those of a run already cleared', async () => {
  const e = await filled([['Question']]);
  await sweep(e, days(2)); assert.equal(kept(e).length, 1);
  await erase(e, 'member-a', days(2)); assert.equal(kept(e).length, 0);
});
