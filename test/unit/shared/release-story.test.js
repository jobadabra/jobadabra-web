// Guard: safety — the release's Instagram story (shared/release-story.js): nothing is posted without the owner's press, a version goes out at most once, and a failure says why. Instagram, Telegram and the browser are fakes.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {brain} from '../../../api/brain.js';
import {picture, tick} from '../../../shared/release-story.js';
import {d1, sql} from '../admin/release-mail-fixture.js';

const NOW = new Date('2026-12-14T10:00:00Z'), later = minutes => new Date(NOW.getTime() + minutes * 60000);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]);
const data = JSON.stringify({version: '0.9.60', sections: [{kind: 'features', title: 'Faster jobs', text: 'Open a job.', emoji: '📧', version: '0.9.60'}]});

// A world with Instagram's container states (`states`, the last one repeats) and what every call saw. `publish` answers media_publish.
function world({states = ['FINISHED'], publish = () => Response.json({id: 'media-1'}), me = () => Response.json({data: [{id: '77', username: 'example.account'}]}), shot = () => new Response(JPEG), on = {}} = {}) {
  const STATS = d1();
  for (const file of ['0133_notify.sql', '0162_notify_text.sql', '0175_release_story.sql', '0178_story_series.sql']) STATS.db.exec(sql(file));
  STATS.db.prepare("INSERT INTO release_mail (version, status, data, created_at) VALUES ('0.9.60', 'sent', ?, ?)").run(data, NOW.toISOString());
  const env = {STATS, INSTAGRAM_TOKEN: 'IGtest', NOTIFY_SECRET: 'vault', BRAIN_BOT_TOKEN: 'bot', BRAIN_WEBHOOK_SECRET: 's', BRAIN_CHAT_ID: '42', BROWSER: {quickAction: async (kind, options) => { shots.push({kind, options}); return shot(); }}, ...on};
  const shots = [], telegram = [], instagram = [];
  const fetcher = async (url, init = {}) => {
    url = String(url);
    if (url.startsWith('https://api.telegram.org/')) { telegram.push({method: url.split('/').pop(), body: init.body instanceof FormData ? Object.fromEntries(init.body) : JSON.parse(init.body)}); return Response.json({ok: true, result: {message_id: 7}}); }
    const path = new URL(url).pathname.replace('/v27.0', '');
    instagram.push({path, body: init.body ? JSON.parse(init.body) : null});
    if (path === '/me/assigned_instagram_accounts') return me();
    if (path === '/77/media') return Response.json({id: 'box-1'});
    if (path === '/77/media_publish') return publish(states);
    if (path === '/box-1') return Response.json({status_code: states.length > 1 ? states.shift() : states[0]});
    throw new Error(`unexpected call ${path}`);
  };
  const row = () => ({...STATS.db.prepare('SELECT status, container, media, reason, tries FROM release_story').get()});
  const press = async (what = 'p', {secret = 's', chat = 42, version = '0.9.60'} = {}) => {
    const work = [];
    const request = new Request('https://www.jobadabra.top/api/brain/telegram', {method: 'POST', headers: {'X-Telegram-Bot-Api-Secret-Token': secret}, body: JSON.stringify({callback_query: {id: 'q', data: `rs:${what}:${version}`, message: {chat: {id: chat}, message_id: 7}}})});
    const answer = await brain(request, env, async () => { throw new Error('a story never starts a workflow'); }, fetcher, {waitUntil: promise => work.push(promise)});
    await Promise.all(work);
    return answer.status;
  };
  const published = () => instagram.filter(call => call.path === '/77/media_publish').length;
  return {env, shots, telegram, instagram, fetcher, row, press, published, run: (at = NOW) => tick(env, at, {fetcher, pause: async () => {}})};
}

test('a new release is drawn at 1080x1920 as a JPEG and offered once with Post and Skip; nothing is posted', async () => {
  const w = world();
  assert.deepEqual(await w.run(), {version: '0.9.60', offered: true});
  assert.deepEqual(await w.run(later(5)), {});
  assert.deepEqual([w.shots.length, w.shots[0].options.viewport, w.shots[0].options.screenshotOptions.type], [1, {width: 1080, height: 1920}, 'jpeg']);
  const [sent] = w.telegram;
  assert.deepEqual([w.telegram.length, sent.method, sent.body.chat_id], [1, 'sendPhoto', '42']);
  assert.match(sent.body.caption, /Instagram story for 0\.9\.60 is ready[\s\S]*@example\.account/);
  assert.deepEqual(JSON.parse(sent.body.reply_markup).inline_keyboard[0].map(button => button.callback_data), ['rs:p:0.9.60', 'rs:s:0.9.60']);
  assert.ok(w.instagram.every(call => call.path === '/me/assigned_instagram_accounts'), 'only the account\'s name was asked');
});

test('the owner\'s press posts the picture\'s public address as a story, once, and the message says so', async () => {
  const w = world({states: ['IN_PROGRESS', 'FINISHED']});
  await w.run();
  const realWait = globalThis.setTimeout; globalThis.setTimeout = (fn, ms, ...rest) => realWait(fn, ms === 2000 ? 0 : ms, ...rest);
  try { await Promise.all([w.press(), w.press()]); } finally { globalThis.setTimeout = realWait; }
  await w.press();
  assert.equal(w.published(), 1);
  const asked = w.instagram.find(call => call.path === '/77/media').body;
  assert.equal(asked.media_type, 'STORIES');
  const shown = await picture(new Request(asked.image_url), w.env, new URL(asked.image_url).pathname);
  assert.deepEqual([shown.status, shown.headers.get('content-type'), [...new Uint8Array(await shown.arrayBuffer())]], [200, 'image/jpeg', [...JPEG]]);
  assert.deepEqual([w.row().status, w.row().media], ['posted', 'media-1']);
  const last = w.telegram.filter(call => call.method === 'editMessageCaption').at(-1).body;
  assert.match(last.caption, /The 0\.9\.60 story is on @example\.account/);
  assert.deepEqual(last.reply_markup.inline_keyboard, []);
});

test('Skip posts nothing, and a later press on Post posts nothing either', async () => {
  const w = world();
  await w.run(); await w.press('s'); await w.press('p');
  assert.deepEqual([w.row().status, w.instagram.filter(call => call.path !== '/me/assigned_instagram_accounts').length], ['skipped', 0]);
});

test('a press that is not the owner\'s, or on a version never offered, reaches Instagram with nothing', async () => {
  const w = world();
  await w.run();
  assert.equal(await w.press('p', {secret: 'wrong'}), 404);
  await w.press('p', {chat: 99}); await w.press('p', {version: '0.1.0'});
  assert.equal(w.instagram.filter(call => call.path !== '/me/assigned_instagram_accounts').length, 0);
  assert.equal(w.row().status, 'offered');
});

test('Instagram\'s refusal is said with its reason, and Try again goes on with the same container', async () => {
  let refuse = true;
  const w = world({publish: () => (refuse ? Response.json({error: {message: 'Publishing limit reached'}}, {status: 400}) : Response.json({id: 'media-2'}))});
  await w.run(); await w.press();
  assert.deepEqual([w.row().status, w.row().reason], ['failed', '400 Publishing limit reached']);
  const said = w.telegram.at(-1).body;
  assert.match(said.caption, /Publishing limit reached/);
  assert.equal(said.reply_markup.inline_keyboard[0][0].callback_data, 'rs:p:0.9.60');
  refuse = false;
  await w.press();
  assert.equal(w.row().status, 'posted');
  assert.equal(w.instagram.filter(call => call.path === '/77/media').length, 1, 'one container, so one story at most');
});

test('a publish whose answer was lost is looked up, never sent a second time', async () => {
  const w = world({states: ['FINISHED'], publish: states => { states.splice(0, states.length, 'PUBLISHED'); throw new Error('timeout'); }});
  await w.run(); await w.press();
  assert.deepEqual([w.row().status, w.published()], ['posted', 1]);
});

test('a post cut off half-way is finished by a later tick, not by one that comes too soon', async () => {
  const w = world({states: ['PUBLISHED']});
  await w.run();
  w.env.STATS.db.prepare("UPDATE release_story SET status = 'posting', container = 'box-1', at = ?").run(NOW.toISOString());
  assert.deepEqual(await w.run(later(2)), {});
  assert.deepEqual(await w.run(later(6)), {version: '0.9.60', posted: true});
  assert.equal(w.published(), 0);
});

test('a drawing that fails is tried three times, with no message and the reason kept', async () => {
  const w = world({shot: () => new Response('busy', {status: 429})});
  for (const minutes of [0, 5, 10, 15, 20]) await w.run(later(minutes));
  assert.deepEqual([w.shots.length, w.telegram.length, w.row().reason], [3, 0, 'the picture could not be drawn (429)']);
});

test('an older story stays pressable until the new one is with the owner, then it is retired', async () => {
  const w = world();
  w.env.STATS.db.prepare("INSERT INTO release_story (version, status, image, picture, at) VALUES ('0.9.59', 'offered', 'old', ?, 'x')").run(JPEG);
  const old = () => ({...w.env.STATS.db.prepare("SELECT status, picture IS NULL AS gone FROM release_story WHERE version = '0.9.59'").get()});
  const telegram = w.env.BRAIN_BOT_TOKEN; w.env.BRAIN_BOT_TOKEN = '';
  await w.run();
  assert.deepEqual(old(), {status: 'offered', gone: 0}, 'the new story was drawn but Telegram did not take it');
  w.env.BRAIN_BOT_TOKEN = telegram; await w.run(later(5));
  assert.deepEqual(old(), {status: 'skipped', gone: 0}, 'its picture stays for the history in Admin');
});

test('switched off in Admin, a new release leaves the older story pressable', async () => {
  const w = world();
  w.env.STATS.db.prepare("INSERT INTO release_story (version, status, image, picture, at) VALUES ('0.9.59', 'offered', 'old', ?, 'x')").run(JPEG);
  w.env.STATS.db.prepare("INSERT INTO notify_settings (event, enabled, at) VALUES ('release-story', 0, 'x')").run();
  assert.deepEqual(await w.run(), {version: '0.9.60', offered: false});
  assert.deepEqual({...w.env.STATS.db.prepare("SELECT status, picture IS NULL AS gone FROM release_story WHERE version = '0.9.59'").get()}, {status: 'offered', gone: 0});
});

test('a second release on a day that already has a release story waits for the next morning', async () => {
  const w = world(), posted = at => w.env.STATS.db.prepare("INSERT INTO release_story (version, status, at) VALUES ('0.9.59', 'posted', ?) ON CONFLICT(version) DO UPDATE SET at = excluded.at").run(at);
  posted('2026-12-14T07:00:00.000Z');
  assert.deepEqual([await w.run(), await w.run(new Date('2026-12-14T22:00:00Z')), await w.run(new Date('2026-12-15T07:30:00Z'))], [{}, {}, {}], 'not that day, not in the night');
  assert.equal(w.telegram.length, 0);
  assert.deepEqual(await w.run(new Date('2026-12-15T08:00:00Z')), {version: '0.9.60', offered: true}, '9:00 in Zurich');
  const free = world();
  free.env.STATS.db.prepare("INSERT INTO release_story (version, status, at) VALUES ('0.9.59', 'posted', '2026-12-13T10:00:00.000Z')").run();
  assert.deepEqual(await free.run(), {version: '0.9.60', offered: true}, 'yesterday\'s story holds nothing back');
});

test('nothing happens without the Instagram token, or for a release older than a day', async () => {
  const off = world({on: {INSTAGRAM_TOKEN: ''}});
  assert.deepEqual(await off.run(), {});
  const old = world();
  assert.deepEqual(await old.run(later(35 * 60)), {});
  assert.deepEqual([off.telegram.length, old.telegram.length, old.shots.length], [0, 0, 0]);
});

test('switched off in Admin, the owner is not asked and nothing is posted', async () => {
  const w = world();
  w.env.STATS.db.prepare("INSERT INTO notify_settings (event, enabled, at) VALUES ('release-story', 0, 'x')").run();
  assert.deepEqual(await w.run(), {version: '0.9.60', offered: false});
  assert.deepEqual([w.telegram.length, w.row().status], [0, 'skipped']);
});

test('a picture address that is not exact shows nothing', async () => {
  const w = world();
  await w.run();
  for (const name of ['0.9.60.jpg', '0.9.60-0000000000000000.jpg', '../admin', '']) assert.equal((await picture(new Request('https://x.example/'), w.env, `/release-story/${name}`)).status, 404);
});
