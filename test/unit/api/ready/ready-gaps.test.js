// Guard: privacy — without it a question's words, an answer or an employer's name could be stored in the column that says why a field was left.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ready, start} from '../../../../api/ready.js';
import {gapsOf} from '../../../../api/ready-gaps.js';
import {tokenFor} from '../../../../shared/guard.js';
import {world} from './ready-world.js';

const now = new Date('2026-12-14T06:00:00Z');
const post = (e, name, headers, body) => ready(new Request(`https://x/api/ready/${name}`, {method: 'POST', headers, body: JSON.stringify(body)}), e, now).then(async answer => ({status: answer.status, body: await answer.json()}));

test('only codes from the two lists are kept, never a word of the page', () => {
  assert.equal(gapsOf(['no_saved_answer:choice', 'sensitive:choice', 'not_taken:text']), '["no_saved_answer:choice","sensitive:choice","not_taken:text"]');
  for (const wrong of [['Do you hold any directorships?'], ['no_saved_answer:Yes'], ['Alex:text'], ['other:text:Acme'], [{why: 'other'}, 7, null], [], undefined, 'other:text']) assert.equal(gapsOf(wrong), null, JSON.stringify(wrong));
  assert.equal(JSON.parse(gapsOf(Array(50).fill('other:text'))).length, 12);
});

test('a result keeps them beside its counts; an app that sends none still counts', async () => {
  const e = await world(['member-a']), key = {'x-api-key': `JPF1.member-a.${await tokenFor('member-a', {STATS_SALT: 'salt'}, 'ai')}`};
  const {body: {batch}} = await post(e, 'batch', key, {night: '2026-12-14', run: '2026-12-14T08:00', contact: {name: 'Alex Example'}, jobs: [0, 1].map(i => ({id: `j${i}`, url: `https://jobs.example.com/acme${i}/1`, title: 'Nurse', company: 'Acme', kit: {answers: []}}))});
  const night = {authorization: `Bearer ${await start(e, batch, now)}`};
  for (const [job, gaps] of [['j0', ['consent:tick', 'Acme:text']], ['j1', undefined]]) assert.equal((await post(e, 'result', night, {job, state: 'partial', filled: 11, left: 1, humanCheck: false, wall: '', ms: 1000, costMicro: 1, gaps})).status, 200);
  assert.deepEqual(e.STATS.db.prepare('SELECT job, gaps FROM ready_jobs ORDER BY job').all().map(row => [row.job, row.gaps]), [['j0', '["consent:tick"]'], ['j1', null]]);
});
