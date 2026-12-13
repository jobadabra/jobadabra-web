// Guard: safety — the Instagram token (shared/instagram.js, shared/instagram-token.js): never in an error or in D1 as plain text, renewed weekly, the owner told when it cannot be. No test reaches Instagram.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {account, prepareStory, refresh} from '../../../shared/instagram.js';
import {instagramToken, keepTokenAlive} from '../../../shared/instagram-token.js';
import {d1, sql} from '../admin/release-mail-fixture.js';

const SEED = 'IGtest-seed-token', day = n => new Date(Date.parse('2026-12-14T05:30:00Z') + n * 86400000);
const env = (extra = {}) => { const STATS = d1(); for (const file of ['0133_notify.sql', '0162_notify_text.sql', '0175_release_story.sql']) STATS.db.exec(sql(file)); return {STATS, NOTIFY_SECRET: 'vault', INSTAGRAM_TOKEN: SEED, ...extra}; };
const answers = (reply, seen = []) => Object.assign(async (url, init) => { seen.push({url: String(url), init}); return reply(String(url)); }, {seen});

test('a refusal says Instagram\'s reason and never the token', async () => {
  const refused = answers(() => Response.json({error: {message: `Bad token ${SEED}`, code: 190}}, {status: 400}));
  assert.deepEqual(await account(refused, SEED), {ok: false, why: '400 Bad token <token>'});
  const down = async url => { throw new Error(`failed: ${url}`); };
  for (const asked of [await refresh(down, SEED), await prepareStory(down, SEED, '1', 'https://x.example/a.jpg')]) { assert.equal(asked.ok, false); assert.ok(!asked.why.includes(SEED), asked.why); }
});

test('a new token is renewed the next day, then once a week, kept sealed, and used from then on', async () => {
  const e = env(), fetcher = answers(() => Response.json({access_token: 'IGtest-second', token_type: 'bearer', expires_in: 5183944}));
  assert.deepEqual(await keepTokenAlive(e, day(0), fetcher), {kept: true});
  assert.equal(fetcher.seen.length, 0, 'Instagram refuses to renew a token younger than a day');
  assert.deepEqual(await keepTokenAlive(e, day(1), fetcher), {refreshed: true});
  assert.equal(await instagramToken(e), 'IGtest-second');
  const row = e.STATS.db.prepare('SELECT * FROM instagram_token').get();
  assert.ok(!JSON.stringify(row).includes('IGtest'), 'no plain token in the database');
  assert.equal(row.expires_at.slice(0, 10), '2027-02-13');
  assert.deepEqual(await keepTokenAlive(e, day(7), fetcher), {kept: true});
  assert.deepEqual(await keepTokenAlive(e, day(8), fetcher), {refreshed: true});
  assert.equal(fetcher.seen.length, 2);
});

test('a token that was already old when it was set is told the next day, with no made-up days left', async () => {
  const e = env({BRAIN_BOT_TOKEN: 'b', BRAIN_CHAT_ID: '42'});
  e.STATS.db.prepare("INSERT INTO notify_settings (event, channel, at) VALUES ('instagram-token', 'users', 'x')").run();
  const fetcher = answers(url => (url.includes('telegram') ? Response.json({ok: true, result: {message_id: 1}}) : Response.json({error: {message: 'Session has expired'}}, {status: 400})));
  await keepTokenAlive(e, day(0), fetcher); await keepTokenAlive(e, day(1), fetcher);
  const text = JSON.parse(fetcher.seen.find(call => call.url.includes('telegram')).init.body).text;
  assert.match(text, /could not be renewed[\s\S]*Session has expired/);
  assert.doesNotMatch(text, /\d+ days?/);
});

test('a new secret from the owner replaces the kept token; without one Instagram is off', async () => {
  const e = env();
  await keepTokenAlive(e, day(0));
  e.INSTAGRAM_TOKEN = 'IGtest-new-secret';
  assert.equal(await instagramToken(e), 'IGtest-new-secret');
  delete e.INSTAGRAM_TOKEN;
  assert.equal(await instagramToken(e), null);
  assert.deepEqual(await keepTokenAlive(e, day(1)), {off: true});
});

test('a renewal that fails tells the owner once a day, with the days left, and keeps the old token', async () => {
  const e = env({BRAIN_BOT_TOKEN: 'b', BRAIN_CHAT_ID: '42'});
  e.STATS.db.prepare("INSERT INTO notify_settings (event, channel, at) VALUES ('instagram-token', 'users', 'x')").run();
  let alive = true;
  const fetcher = answers(url => (url.includes('telegram') ? Response.json({ok: true, result: {message_id: 1}}) : alive ? Response.json({access_token: 'IGtest-second', expires_in: 59 * 86400}) : Response.json({error: {message: 'Session has expired'}}, {status: 400})));
  await keepTokenAlive(e, day(0), fetcher); await keepTokenAlive(e, day(1), fetcher);
  alive = false;
  assert.deepEqual(await keepTokenAlive(e, day(50), fetcher), {failed: '400 Session has expired'});
  await keepTokenAlive(e, day(50.1), fetcher);
  const told = fetcher.seen.filter(call => call.url.includes('telegram'));
  assert.equal(told.length, 1);
  assert.match(JSON.parse(told[0].init.body).text, /ends in 10 days[\s\S]*Session has expired/);
  assert.equal(await instagramToken(e), 'IGtest-second');
});
