// Guard: safety — the Instagram story of the day (shared/story-series.js): nothing is posted without the owner's press, one offer a day, an episode goes out at most once, and a failure says Instagram's reason. Instagram and Telegram are fakes.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {brain} from '../../../api/brain.js';
import {comingUp, tick} from '../../../shared/story-series.js';
import {SERIES} from '../../../shared/story-episodes.js';
import {d1, sql} from '../admin/release-mail-fixture.js';

const NOW = new Date('2026-12-16T09:00:00Z');   // 10:00 in Zurich
const after = (minutes, days = 0) => new Date(NOW.getTime() + minutes * 60000 + days * 86400000);
const FIRST = SERIES[0].slug, SECOND = SERIES[1].slug;

// `states` = the container's states in turn (the last repeats); `publish` answers media_publish.
function world({states = ['FINISHED'], publish = () => Response.json({id: 'media-1'}), me = () => Response.json({data: [{id: '77', username: 'example.account'}]}), detail = '', on = {}} = {}) {
  const STATS = d1();
  for (const file of ['0133_notify.sql', '0162_notify_text.sql', '0175_release_story.sql', '0179_story_series.sql']) STATS.db.exec(sql(file));
  const telegram = [], instagram = [], assets = [];
  let message = 0, box = 0, refused = 0, telegramDown = false;
  const env = {STATS, INSTAGRAM_TOKEN: 'IGtest', NOTIFY_SECRET: 'vault', BRAIN_BOT_TOKEN: 'bot', BRAIN_WEBHOOK_SECRET: 's', BRAIN_CHAT_ID: '42', ASSETS: {fetch: async request => { assets.push(new URL(request.url).pathname); return new Response('file'); }}, ...on};
  const fetcher = async (url, init = {}) => {
    url = String(url);
    if (url.startsWith('https://api.telegram.org/')) {
      const call = {method: url.split('/').pop(), body: init.body instanceof FormData ? Object.fromEntries(init.body) : JSON.parse(init.body)};
      if (telegramDown) return Response.json({ok: false, description: 'Bad Gateway'}, {status: 502});
      telegram.push(call); return Response.json({ok: true, result: {message_id: /^send/.test(call.method) ? ++message : call.body.message_id}});
    }
    const path = new URL(url).pathname.replace('/v27.0', '');
    instagram.push({path, body: init.body ? JSON.parse(init.body) : null});
    if (path === '/me/assigned_instagram_accounts') return me();
    if (path === '/77/media') return refused-- > 0 ? Response.json({error: {message: 'busy'}}, {status: 400}) : Response.json({id: `box-${++box}`});
    if (path === '/77/media_publish') return publish(states);
    if (path === '/media-1') return Response.json({permalink: 'https://www.instagram.com/stories/example.account/123/'});
    if (/^\/box-\d+$/.test(path)) return Response.json({status_code: states.length > 1 ? states.shift() : states[0], status: detail});
    throw new Error(`unexpected call ${path}`);
  };
  const press = async (what, day, {secret = 's', chat = 42, id = 1} = {}) => {
    const work = [];
    const request = new Request('https://www.jobadabra.top/api/brain/telegram', {method: 'POST', headers: {'X-Telegram-Bot-Api-Secret-Token': secret}, body: JSON.stringify({callback_query: {id: 'q', data: `ss:${what}:${day}`, message: {chat: {id: chat}, message_id: id}}})});
    const answer = await brain(request, env, async () => { throw new Error('a story never starts a workflow'); }, fetcher, {waitUntil: promise => work.push(promise)});
    const real = globalThis.setTimeout; globalThis.setTimeout = (fn, ms, ...rest) => real(fn, ms === 2000 ? 0 : ms, ...rest);
    try { await Promise.all(work); } finally { globalThis.setTimeout = real; }
    return answer.status;
  };
  return {env, telegram, instagram, assets, press, run: (at = NOW, series = SERIES) => tick(env, at, {fetcher, pause: async () => {}, series}),
    rows: () => STATS.db.prepare('SELECT * FROM story_series ORDER BY day').all().map(row => ({...row})), put: (day, slug, status, at = `${day}T10:00:00.000Z`, extra = {}) => STATS.db.prepare('INSERT INTO story_series (day, slug, status, at, message, container) VALUES (?, ?, ?, ?, ?, ?)').run(day, slug, status, at, extra.message ?? 50, extra.container ?? ''),
    down: value => { telegramDown = value; }, refuseMedia: times => { refused = times; }, published: () => instagram.filter(call => call.path === '/77/media_publish').length, last: () => telegram.filter(call => call.method === 'editMessageCaption').at(-1).body};
}
// The press uses the real clock for `at`; a test that goes on to the next day puts the row on its own day.
const settleOn = (w, day) => w.env.STATS.db.prepare('UPDATE story_series SET at = ? WHERE day = ?').run(`${day}T10:05:00.000Z`, day);

test('from 10:00 in Zurich the first story is sent once, as a video with Post and Skip; nothing is posted', async () => {
  const w = world();
  assert.deepEqual(await w.run(after(-5)), {}, 'not before 10:00');
  assert.deepEqual(await w.run(), {day: '2026-12-16', offered: FIRST});
  assert.deepEqual([await w.run(after(5)), await w.run(after(600))], [{}, {}]);
  const [sent] = w.telegram;
  assert.deepEqual([w.telegram.length, sent.method, sent.body.chat_id, sent.body.video.type, sent.body.width], [1, 'sendVideo', '42', 'video/mp4', '1080']);
  assert.match(sent.body.caption, /Instagram story 1 of 7: What it is[\s\S]*Hand it over\.[\s\S]*@example\.account/);
  assert.deepEqual(JSON.parse(sent.body.reply_markup).inline_keyboard[0].map(button => button.callback_data), ['ss:p:2026-12-16', 'ss:s:2026-12-16']);
  assert.deepEqual([w.instagram.filter(call => call.path === '/77/media').length, w.published()], [1, 0], 'Instagram prepares the file; nobody sees it');
});

test('the owner\'s press posts the video once, however often it is pressed, and the message says Posted with the link', async () => {
  const w = world({states: ['IN_PROGRESS', 'FINISHED']});
  await w.run();
  await Promise.all([w.press('p', '2026-12-16'), w.press('p', '2026-12-16')]); await w.press('p', '2026-12-16');
  assert.equal(w.published(), 1);
  assert.deepEqual(w.instagram.find(call => call.path === '/77/media').body, {media_type: 'STORIES', video_url: `https://www.jobadabra.top/stories/${SERIES[0].file}.mp4`});
  assert.equal(w.rows()[0].status, 'posted');
  assert.match(w.last().caption, /Posted ✓ story 1 of 7[\s\S]*https:\/\/www\.instagram\.com\/stories\/example\.account\/123\//);
  assert.deepEqual(w.last().reply_markup.inline_keyboard, []);
});

test('the next day brings the next story; a picture is sent and posted as a picture', async () => {
  const still = SERIES.find(episode => !episode.video), w = world();
  await w.run(); await w.press('p', '2026-12-16'); settleOn(w, '2026-12-16');
  assert.deepEqual(await w.run(after(120)), {}, 'one story a day');
  assert.deepEqual(await w.run(after(0, 1)), {day: '2026-12-17', offered: SECOND});
  const p = world();
  await p.run(NOW, [still]); await p.press('p', '2026-12-16');
  assert.equal(p.telegram[0].method, 'sendPhoto');
  assert.deepEqual(p.instagram.find(call => call.path === '/77/media').body, {media_type: 'STORIES', image_url: `https://www.jobadabra.top/stories/${still.file}.jpg`});
});

test('a skipped story posts nothing and is offered again the next day', async () => {
  const w = world();
  await w.run(); await w.press('s', '2026-12-16');
  assert.match(w.last().caption, /offered again tomorrow/);
  await w.press('p', '2026-12-16');
  assert.deepEqual([w.rows()[0].status, w.published()], ['skipped', 0]);
  assert.deepEqual(await w.run(after(60)), {});
  assert.deepEqual(await w.run(after(0, 1)), {day: '2026-12-17', offered: FIRST});
});

test('a story nobody pressed is offered again the next day, and the old message loses its buttons only once the new one arrived', async () => {
  const w = world();
  await w.run();
  w.down(true);
  assert.match((await w.run(after(0, 1))).failed, /Telegram did not take it/);
  assert.equal(w.rows()[0].status, 'offered', 'the old message still works');
  w.down(false);
  assert.deepEqual(await w.run(after(5, 1)), {day: '2026-12-17', offered: FIRST});
  assert.equal(w.rows()[0].status, 'missed');
  assert.deepEqual([w.last().message_id, w.last().reply_markup.inline_keyboard], [1, []]);
  await w.press('p', '2026-12-16');
  assert.equal(w.published(), 0, 'the old message posts nothing any more');
});

test('a story posted from yesterday\'s message is never posted again from today\'s', async () => {
  const w = world();
  w.put('2026-12-16', FIRST, 'posted'); w.put('2026-12-17', FIRST, 'offered');
  await w.press('p', '2026-12-17');
  assert.deepEqual([w.published(), w.rows()[1].status], [0, 'offered']);
});

test('a press that is not the owner\'s, or for a day never offered, reaches Instagram with nothing', async () => {
  const w = world();
  await w.run();
  assert.equal(await w.press('p', '2026-12-16', {secret: 'wrong'}), 404);
  await w.press('p', '2026-12-16', {chat: 99}); await w.press('p', '2026-01-01');
  assert.deepEqual([w.published(), w.rows()[0].status], [0, 'offered']);
});

test('a file Instagram dropped before the press is handed over anew and posted by the same press', async () => {
  const w = world({states: ['EXPIRED', 'FINISHED']});
  await w.run(); await w.press('p', '2026-12-16');
  assert.deepEqual([w.rows()[0].status, w.rows()[0].container, w.published()], ['posted', 'box-2', 1]);
});

test('a preparation Instagram refuses at the offer is done at the press', async () => {
  const w = world(); w.refuseMedia(1);
  assert.deepEqual(await w.run(), {day: '2026-12-16', offered: FIRST});
  await w.press('p', '2026-12-16');
  assert.deepEqual([w.rows()[0].status, w.published()], ['posted', 1]);
});

test('Instagram\'s exact refusal is in the message with Try again, which goes on with the same container', async () => {
  let refuse = true;
  const w = world({publish: () => (refuse ? Response.json({error: {message: 'Publishing limit reached'}}, {status: 400}) : Response.json({id: 'media-1'}))});
  await w.run(); await w.press('p', '2026-12-16');
  assert.match(w.last().caption, /Why: 400 Publishing limit reached/);
  assert.equal(w.last().reply_markup.inline_keyboard[0][0].callback_data, 'ss:p:2026-12-16');
  refuse = false; await w.press('p', '2026-12-16');
  assert.equal(w.rows()[0].status, 'posted');
  assert.equal(w.instagram.filter(call => call.path === '/77/media').length, 1);
});

test('a video Instagram cannot read says Instagram\'s words, and Try again hands it over anew', async () => {
  const w = world({states: ['ERROR'], detail: 'Error: 2207026 unsupported format'});
  await w.run(); await w.press('p', '2026-12-16');
  assert.match(w.last().caption, /could not use the video \(Error: 2207026 unsupported format\)/);
  assert.equal(w.rows()[0].container, '');
});

test('a video Instagram is still preparing is finished by the very next tick, once', async () => {
  const w = world({states: [...Array(6).fill('IN_PROGRESS'), 'FINISHED']});
  await w.run(); await w.press('p', '2026-12-16');
  assert.deepEqual([w.rows()[0].status, w.published()], ['posting', 0]);
  assert.deepEqual(await w.run(after(5)), {day: '2026-12-16', posted: FIRST});
  assert.equal(w.published(), 1);
  assert.equal(w.instagram.filter(call => call.path === '/77/media').length, 1);
});

test('a publish whose answer was lost is looked up, never sent a second time; a story already out links to the account', async () => {
  const w = world({publish: states => { states.splice(0, states.length, 'PUBLISHED'); throw new Error('timeout'); }});
  await w.run(); await w.press('p', '2026-12-16');
  assert.deepEqual([w.rows()[0].status, w.published(), w.rows()[0].link], ['posted', 1, 'https://www.instagram.com/stories/example.account/']);
});

test('a dead token is told with its reason instead of an offer that cannot work', async () => {
  const w = world({me: () => Response.json({error: {message: 'The session has been invalidated'}}, {status: 400})});
  await w.run();
  assert.match(w.telegram[0].body.caption, /Not posted yet[\s\S]*The session has been invalidated/);
});

test('when every story is posted the owner is told once that none is left', async () => {
  const w = world(), two = SERIES.slice(0, 2);
  w.put('2026-12-14', FIRST, 'posted'); w.put('2026-12-15', SECOND, 'posted');
  assert.deepEqual(await w.run(NOW, two), {ranOut: true});
  assert.deepEqual([await w.run(after(5), two), await w.run(after(0, 1), two)], [{}, {}]);
  assert.equal(w.telegram.length, 1);
  assert.match(w.telegram[0].body.text, /No stories left for tomorrow[\s\S]*weekly/);
  assert.deepEqual(await w.run(after(0, 2), SERIES.slice(0, 3)), {day: '2026-12-18', offered: SERIES[2].slug}, 'a new batch goes on by itself');
});

test('switched off in Admin, or without Instagram\'s token, nothing is sent and no day is used up', async () => {
  const w = world(), off = world({on: {INSTAGRAM_TOKEN: ''}});
  w.env.STATS.db.prepare("INSERT INTO notify_settings (event, enabled, at) VALUES ('story-of-the-day', 0, 'x')").run();
  assert.deepEqual([await w.run(), await off.run()], [{}, {}]);
  assert.deepEqual([w.telegram.length, w.rows().length, off.rows().length], [0, 0, 0]);
  w.env.STATS.db.prepare("UPDATE notify_settings SET enabled = 1").run();
  assert.deepEqual(await w.run(after(30)), {day: '2026-12-16', offered: FIRST});
});

test('a file that is missing is tried three times that day, with no message and the reason kept', async () => {
  const w = world({on: {ASSETS: {fetch: async () => new Response('', {status: 404})}}});
  for (const minutes of [0, 5, 10, 15, 20]) await w.run(after(minutes));
  assert.deepEqual([w.telegram.length, w.rows()[0].tries], [0, 3]);
  assert.match(w.rows()[0].reason, /is not on the site \(404\)/);
});

test('the dates to come: today until today is settled, then from tomorrow, one a day', () => {
  const days = (rows, now = NOW) => comingUp(rows, now).slice(0, 2).map(item => [item.episode.slug, item.day]);
  assert.deepEqual(days([]), [[FIRST, '2026-12-16'], [SECOND, '2026-12-17']]);
  assert.deepEqual(days([{day: '2026-12-16', slug: FIRST, status: 'offered'}]), [[FIRST, '2026-12-16'], [SECOND, '2026-12-17']]);
  assert.deepEqual(days([{day: '2026-12-16', slug: FIRST, status: 'skipped'}]), [[FIRST, '2026-12-17'], [SECOND, '2026-12-18']]);
  assert.deepEqual(days([{day: '2026-12-16', slug: FIRST, status: 'posted', at: NOW.toISOString()}])[0], [SECOND, '2026-12-17']);
});
