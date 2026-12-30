// Guard: privacy — without it /privacy could promise the CV stays home while we take it, or announce a feature nobody can use. The words follow READY_CLOUD (shared/cloud-words.js), never a merge.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {LEFT, RESTORE, WORDS, cloudPage, withCloudWords, wordsFollow} from '../../../shared/cloud-words.js';

const page = name => readFileSync(new URL(`../../../web/public/${name}.html`, import.meta.url), 'utf8');
const visit = (path, env) => cloudPage(new Request(`https://x${path}`), env, new Response(page(path.slice(1)), {headers: {etag: 'old', 'content-type': 'text/html'}}));

test('switch off: the pages say what is true today, untouched', async () => {
  for (const path of ['/privacy', '/faq']) assert.equal(await (await visit(path, {READY_CLOUD: 'off'})).text(), page(path.slice(1)));
  assert.match(page('privacy'), /For Always on, your CV file is not sent to our servers\./);
});

test('switch on: the old promises are gone, the new words are there, and a cached old page is not confirmed', async () => {
  const privacy = await visit('/privacy', {READY_CLOUD: 'on'}), text = await privacy.text(), faq = await (await visit('/faq', {READY_CLOUD: 'on'})).text();
  assert.doesNotMatch(text, /For Always on, your CV file is not sent|being tested; not offered yet/);
  for (const words of [/24 hours at most/, /30 days at most/, /video of the fill/, /cookies and storage/, /asks for your agreement/, /turn Always on off in Settings and all of it is deleted at once/, /Our server decrypts it/]) assert.match(text, words);
  assert.doesNotMatch(faq, /only on your computer, even with hosted Always on/);
  assert.equal(privacy.headers.get('etag'), null);
  assert.equal(text.includes('<!--cloud:'), false);
});

test('a page that lost its marks fails loudly, and no words claim what is not so', () => {
  assert.throws(() => withCloudWords('/privacy', '<p>rewritten</p>'), /no mark privacyCv/);
  assert.doesNotMatch(Object.values(WORDS).join(' '), /only you can read|end-to-end encrypted|everything is encrypted/i);
});

test('the Telegram words are on /privacy only while that switch is on, and neither switch drops the other\'s words', async () => {
  const text = async env => (await visit('/privacy', env)).text(), only = /The link goes only to your own e-mail address\./, chat = /and, if you say yes to it in the app, to your own Telegram chat\./;
  const phone = {READY_PHONE: 'on', READY_PHONE_TELEGRAM: 'on'};
  for (const env of [{}, {READY_PHONE: 'on'}, {READY_PHONE_TELEGRAM: 'on'}]) assert.equal(await text(env), page('privacy'), JSON.stringify(env));
  assert.match(page('privacy'), only);
  assert.doesNotMatch(page('privacy'), chat);
  for (const env of [phone, {...phone, READY_CLOUD: 'on'}]) {
    const now = await text(env);
    for (const words of [chat, /keeps your bot's key and your chat number, encrypted/, /turn this off, turn off Always on, disconnect Telegram or delete everything/, /Telegram, which can read it/, /a live picture of the page/, /sent only when you press Send/]) assert.match(now, words);
    assert.doesNotMatch(now, only);
  }
  const mailed = await text({READY_CLOUD: 'on', READY_PHONE: 'on'});
  assert.match(mailed, only);
  assert.doesNotMatch(mailed, chat);
  assert.doesNotMatch(await text({READY_CLOUD: 'on'}), /from your phone/);
});

test('the iPhone app\'s words are on /privacy only while its switch and the phone page\'s are both on, beside the others\' words', async () => {
  const says = "reached through your phone's mobile data while the form is open";
  for (const env of [{READY_PHONE_NET: 'on'}, {READY_PHONE: 'on'}, {READY_CLOUD: 'on', READY_PHONE: 'on'}, {READY_CLOUD: 'on', READY_PHONE_NET: 'on'}]) assert.ok(!withCloudWords('/privacy', page('privacy'), env).includes(says), JSON.stringify(env));
  for (const more of [{}, {READY_CLOUD: 'on'}, {READY_PHONE_TELEGRAM: 'on'}]) {
    const env = {READY_PHONE: 'on', READY_PHONE_NET: 'on', ...more}, said = withCloudWords('/privacy', page('privacy'), env);
    assert.equal(wordsFollow(env), true);
    assert.equal(said.split(says).length, 2, JSON.stringify(env));
    assert.match(said, /The link goes only to your own e-mail address/);
    assert.match(said, /A form kept open for you is sent only when you press Send/);
  }
});

test('the 7 more days of an unsent form are said on both pages only while that switch is on, right after the 24 hours', () => {
  const both = env => ['privacy', 'faq'].map(name => withCloudWords(`/${name}`, page(name), env));
  for (const text of both({READY_CLOUD: 'on', READY_HELD_COPY: 'off'})) assert.doesNotMatch(text, /7 more days/);
  const [privacy, faq] = both({READY_CLOUD: 'on', READY_HELD_COPY: 'on'});
  assert.match(privacy, /your Claude key included\. The one exception is a form you have not sent, if you agreed in the app to keep it longer: .*stay 7 more days\. Not your CV or letter files, and no video\. .* when you cancel it\. The proof that an application was sent/);
  assert.match(faq, /for 24 hours at most\. If you agree to it in the app, your answers in a form you have not sent stay 7 more days\./);
});

test('that the text of empty questions is kept 30 days is said once on /privacy, with the servers open or not', () => {
  for (const env of [{}, {READY_CLOUD: 'on'}, {READY_CLOUD: 'on', READY_PHONE: 'on', READY_HELD_COPY: 'on'}]) assert.equal(withCloudWords('/privacy', page('privacy'), env).split(LEFT).length, 2, JSON.stringify(env));
});

test('Restore from Always on is on /privacy only while its switch is on, beside the others\' words', async () => {
  for (const env of [{}, {HOSTED_RESTORE: 'off'}, {READY_CLOUD: 'on'}]) assert.doesNotMatch(await (await visit('/privacy', env)).text(), /Restore from Always on/, JSON.stringify(env));
  for (const env of [{HOSTED_RESTORE: 'on'}, {HOSTED_RESTORE: 'on', READY_CLOUD: 'on'}, {HOSTED_RESTORE: 'on', READY_PHONE: 'on', READY_PHONE_NET: 'on'}]) assert.equal((await (await visit('/privacy', env)).text()).split(RESTORE).length, 2, JSON.stringify(env));
  assert.equal(await (await visit('/faq', {HOSTED_RESTORE: 'on'})).text(), page('faq'));
});
