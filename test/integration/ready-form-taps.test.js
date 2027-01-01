// The phone's page of a held form, in a real browser against a stand-in server: one tap is enough right after typing, and what is being typed or chosen stays while answers are saved
// (seen on the owner's iPhone, 24 Dec 2026: the first tap after an answer was lost). Skipped where no playwright-core is found: PLAYWRIGHT_CORE=<path> node --test test/integration/ready-form-taps.test.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import {test} from 'node:test';

const web = new URL('../../web/public/', import.meta.url), ORIGIN = 'http://form.test';
const CHROME = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome'].find(file => file && fs.existsSync(file));
let pw = null;
try { pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core'); } catch {}

/** Runs in the page: our server as this page meets it. A saved answer is confirmed only when the test calls `confirm()`. */
function standIn() {
  const choices = [['', 'Please choose'], ['y', 'Yes'], ['n', 'No']].map(([value, text]) => ({value, text}));
  const fields = [['a', 'First name', 'text'], ['b', 'Last name', 'text'], ['c', 'Allowed to work?', 'list'], ['d', 'Why here?', 'long']].map(([id, label, type]) => ({id, label, type, value: '', left: id !== 'd', options: choices}));
  window.fetch = async () => new Response(JSON.stringify({ok: true, title: 'Office Assistant', company: 'Practice Co', form: window.taken ? {held: false, check: false, taken: true} : {held: true, check: false}, press: {state: 'idle'}}));
  window.sent = [];
  window.WebSocket = class {
    readyState = 1;
    constructor() { const say = m => this.onmessage({data: JSON.stringify(m)}), all = () => { say({kind: 'needs', left: []}); say({kind: 'fields', fields}); }; this.all = all;
      window.confirm = () => { for (const m of window.sent.splice(0)) { Object.assign(fields.find(f => f.id === m.id), {value: m.value, left: !m.value}); say({kind: 'set', id: m.id, ok: true}); } all(); };
      setTimeout(() => this.onopen()); }
    send(text) { const m = JSON.parse(text); if (m.t === 'fields') this.all(); if (m.t === 'set') window.sent.push(m); }
    close() { setTimeout(() => this.onclose?.()); }
  };
}

test('one tap is enough after typing, and saving an answer disturbs nothing the person has in hand', async t => {
  if (!pw) return t.skip('playwright-core not found (set PLAYWRIGHT_CORE)');
  const browser = await pw.chromium.launch({headless: true, ...(CHROME ? {executablePath: CHROME} : {})});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport: {width: 390, height: 844}});
  await page.route('**/*', route => { const name = new URL(route.request().url()).pathname.slice(1), file = new URL(name === 'ready-form' ? 'ready-form.html' : name, web); return fs.existsSync(file) ? route.fulfill({path: file.pathname}) : route.fulfill({status: 404}); });
  await page.addInitScript(standIn);
  await page.goto(`${ORIGIN}/ready-form`);
  const press = async spot => { const box = await page.locator(spot).boundingBox(); await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); };
  const inHand = () => page.evaluate(() => document.activeElement.id);

  await press('#f-a'); await page.keyboard.type('Robin');
  await page.evaluate(() => { window.next = document.getElementById('f-b'); });
  await press('#f-b'); await page.keyboard.type('Exa');
  await page.getByText('Saving…').first().waitFor();
  await page.evaluate(() => window.confirm());
  await page.keyboard.type('mple');
  assert.equal(await page.evaluate(() => window.next === document.activeElement), true, 'the same box, never rebuilt: the keyboard and an open list live on it');
  assert.equal(await page.inputValue('#f-b'), 'Example', 'words typed while another answer was saved');

  await press('.row');   // an optional question, tapped straight from the box above
  assert.equal(await inHand(), 'f-d', 'one tap opens it');
  await page.evaluate(() => { window.list = document.getElementById('f-c'); window.confirm(); });
  await page.selectOption('#f-c', 'y');
  await page.waitForFunction(() => window.sent.length); await page.evaluate(() => window.confirm());
  await page.getByText('Ready to send').waitFor();
  assert.deepEqual(await page.evaluate(() => [window.list.isConnected, ...['a', 'b', 'c'].map(id => document.getElementById(`f-${id}`).value)]), [true, 'Robin', 'Example', 'y']);
  assert.equal(await page.locator('.foot .btn').isEnabled(), true, 'Send opens once everything is saved');
});

test('the computer takes the job while the page is open: it ends within 15 seconds and reads back what was typed', async t => {
  if (!pw) return t.skip('playwright-core not found (set PLAYWRIGHT_CORE)');
  const browser = await pw.chromium.launch({headless: true, ...(CHROME ? {executablePath: CHROME} : {})});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport: {width: 390, height: 844}});
  await page.route('**/*', route => { const name = new URL(route.request().url()).pathname.slice(1), file = new URL(name === 'ready-form' ? 'ready-form.html' : name, web); return fs.existsSync(file) ? route.fulfill({path: file.pathname}) : route.fulfill({status: 404, body: ''}); });
  await page.clock.install();
  await page.addInitScript(standIn);
  await page.goto(`${ORIGIN}/ready-form`);
  await page.clock.runFor(1000);
  await page.fill('#f-a', 'Robin');
  await page.locator('#f-b').focus();   // leaving the box hands the words over
  await page.clock.runFor(1000);   // the redraw owed to the first answer is done before the next words are typed
  await page.fill('#f-b', 'Example');   // still in the box when the computer takes the job: nothing handed over yet
  // Chrome fires `change` as a focused box is removed, which hands the words over by chance; a phone browser need not, so the box stays silent here.
  await page.evaluate(() => { document.getElementById('f-b').onchange = null; });
  await page.evaluate(() => { window.taken = true; });
  await page.clock.runFor(16_000);
  await page.getByText('Your computer has this job now').waitFor();
  assert.equal(await page.getByText('First name: Robin').count(), 1);
  assert.equal(await page.getByText('Last name: Example').count(), 1);
  assert.equal(await page.locator('#f-a').count(), 0, 'nothing left to type into');
  if (process.env.SHOT) await page.screenshot({path: process.env.SHOT});
});
