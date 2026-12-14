// Guard: safety — Instagram's token (shared/instagram.js, shared/instagram-token.js): never in an error, only ever the one account it was given, and the owner is told when it stops working. No test reaches Instagram.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {account, prepareStory} from '../../../shared/instagram.js';
import {checkInstagram} from '../../../shared/instagram-token.js';
import {d1, sql} from '../admin/release-mail-fixture.js';

const TOKEN = 'EAAtest-token', NOW = new Date('2026-12-14T05:30:00Z');
const answers = (reply, seen = []) => Object.assign(async (url, init) => { seen.push({url: String(url), init}); return reply(String(url)); }, {seen});
const refusal = () => Response.json({error: {message: `The session of ${TOKEN} has been invalidated`, code: 190}}, {status: 400});
function env(extra = {}) {
  const STATS = d1();
  for (const file of ['0133_notify.sql', '0162_notify_text.sql']) STATS.db.exec(sql(file));
  STATS.db.prepare("INSERT INTO notify_settings (event, channel, at) VALUES ('instagram-token', 'users', 'x')").run();
  return {STATS, NOTIFY_SECRET: 'vault', INSTAGRAM_TOKEN: TOKEN, BRAIN_BOT_TOKEN: 'b', BRAIN_CHAT_ID: '42', ...extra};
}

test('a refusal says Instagram\'s reason and never the token; the token travels only in the header', async () => {
  const refused = answers(refusal);
  assert.deepEqual(await account(refused, TOKEN), {ok: false, why: '400 The session of <token> has been invalidated'});
  assert.ok(refused.seen[0].url.startsWith('https://graph.facebook.com/') && !refused.seen[0].url.includes(TOKEN), refused.seen[0].url);
  const down = async () => { throw new Error(`failed with ${TOKEN}`); };
  for (const asked of [await account(down, TOKEN), await prepareStory(down, TOKEN, '1', {image: 'https://x.example/a.jpg'})]) { assert.equal(asked.ok, false); assert.ok(!asked.why.includes(TOKEN), asked.why); }
});

test('the account is the only one the token covers: none, or two to choose from, is a refusal', async () => {
  const of = data => account(answers(() => Response.json({data})), TOKEN);
  assert.deepEqual(await of([{id: '77', username: 'example.account'}]), {ok: true, id: '77', name: 'example.account'});
  assert.deepEqual(await of([]), {ok: false, why: 'the access covers no Instagram account'});
  assert.deepEqual(await of([{id: '77'}, {id: '78'}]), {ok: false, why: 'the access covers more than one Instagram account'});
});

test('the daily check is quiet while the token works, and off without one', async () => {
  const works = answers(() => Response.json({data: [{id: '77', username: 'example.account'}]}));
  assert.deepEqual(await checkInstagram(env(), NOW, works), {works: true});
  assert.equal(works.seen.length, 1);
  assert.deepEqual(await checkInstagram(env({INSTAGRAM_TOKEN: ''}), NOW, works), {off: true});
  assert.equal(works.seen.length, 1);
});

test('a refused token is told to the owner with the reason; an Instagram outage is not', async () => {
  const of = reply => answers(url => (url.includes('telegram') ? Response.json({ok: true, result: {message_id: 1}}) : reply()));
  const refused = of(refusal);
  assert.deepEqual(await checkInstagram(env(), NOW, refused), {refused: '400 The session of <token> has been invalidated'});
  const told = refused.seen.filter(call => call.url.includes('telegram'));
  assert.equal(told.length, 1);
  assert.match(JSON.parse(told[0].init.body).text, /stopped working[\s\S]*has been invalidated/);
  for (const down of [() => { throw new Error('timeout'); }, () => Response.json({}, {status: 503}), () => Response.json({}, {status: 429})]) {
    const out = of(down);
    assert.ok((await checkInstagram(env(), NOW, out)).unknown);
    assert.ok(out.seen.every(call => !call.url.includes('telegram')));
  }
});

test('the proof tool can prepare a story but has no way to publish one', async () => {
  const {readFileSync} = await import('node:fs');
  const code = readFileSync(new URL('../../../tools/story-proof.mjs', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '');
  assert.match(code, /prepareStory/, 'positive control');
  assert.doesNotMatch(code, /publish(Story|\w*\()|media_publish|import \*/);
});
