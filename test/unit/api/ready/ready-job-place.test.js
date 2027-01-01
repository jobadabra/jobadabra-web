import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ready, start} from '../../../../api/ready.js';
import {tokenFor} from '../../../../shared/guard.js';
import {world} from './ready-world.js';

const now = new Date('2026-12-14T06:00:00Z');
const post = (e, name, headers, body) => ready(new Request(`https://x/api/ready/${name}`, {method: 'POST', headers, body: JSON.stringify(body)}), e, now).then(async answer => ({status: answer.status, body: await answer.json()}));

// Why (31 Dec 2026): the site kept only the fields it lists, so "do you live where this role is?" was answered on our server without knowing where the role is.
test("a job's place reaches the run; an app that sends none gives an empty one", async () => {
  const e = await world(['member-a']), key = {'x-api-key': `JPF1.member-a.${await tokenFor('member-a', {STATS_SALT: 'salt'}, 'ai')}`};
  const jobs = ['Zurich, Switzerland', undefined, 'x'.repeat(500)].map((location, i) => ({id: `j${i}`, url: `https://jobs.example.com/acme${i}/1`, title: 'Nurse', company: 'Acme', location}));
  const {body: {batch}} = await post(e, 'batch', key, {night: '2026-12-14', run: '2026-12-14T08:00', contact: {name: 'Alex Example'}, jobs});
  const night = {authorization: `Bearer ${await start(e, batch, now)}`};
  const got = await (await ready(new Request('https://x/api/ready/batch', {headers: night}), e, now)).json();
  assert.deepEqual(got.jobs.map(job => [job.id, job.location.length]).sort(), [['j0', 19], ['j1', 0], ['j2', 200]]);
});
