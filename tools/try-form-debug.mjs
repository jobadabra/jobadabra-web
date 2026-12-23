// Try one form: keep the fill's decisions and the page-kind answers with the result (never in the public run log).
import fs from 'node:fs';
const file = 'desktop/ready-fill/stand-in.mjs';
let text = fs.readFileSync(file, 'utf8');
const swap = (from, to) => { if (!text.includes(from)) throw new Error('stand-in changed: ' + from); text = text.replace(from, to); };
swap('asked.push(route);', "asked.push(route); if (process.env.JP_NIGHT_DEBUG && route === '/extension/log') { try { for (const e of JSON.parse(body).entries || []) console.log('decide', String(e.text).slice(0, 120), JSON.stringify(e.fields || {}).slice(0, 12000)); } catch { console.log('decide: unreadable'); } }");
swap("response.writeHead(200, HEADERS); response.end(JSON.stringify(found));", "if (process.env.JP_NIGHT_DEBUG && route === '/extension/page-kind') console.log('page-kind', JSON.stringify(found).slice(0, 600)); response.writeHead(200, HEADERS); response.end(JSON.stringify(found));");
fs.writeFileSync(file, text);
// Temporary (the phone a page rewrites): keep the phone box's own markup and what was typed in the handoff artifact (made-up person).
const live = 'desktop/ready-fill/live.mjs';
let code = fs.readFileSync(live, 'utf8');
const at = "ours: ours(e), declares:";
if (!code.includes(at)) throw new Error('live.mjs changed: ' + at);
code = code.replace(at, "attrs: e.type === 'tel' ? {max: e.getAttribute('maxlength'), ph: e.placeholder, typed: e.dataset.jobadabraTyped, hist: e.dataset.jpHist, box: (e.parentElement?.parentElement?.parentElement?.parentElement?.outerHTML || '').slice(0, 3000), tries: ['+41 44 000 00 00', '+41440000000', '44 000 00 00', '440000000', '044 000 00 00'].map(v => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(e, ''); e.dispatchEvent(new Event('input', {bubbles: true})); set.call(e, v); e.dispatchEvent(new Event('input', {bubbles: true})); return [v, e.value]; })} : undefined, " + at);
fs.writeFileSync(live, code);
// Temporary: every value the phone box takes during the fill, with the time and the country button's words then (made-up person).
const reader = 'extension/page/typed-check.js';
fs.appendFileSync(reader, `
;setInterval(() => { for (const e of document.querySelectorAll('input[type=tel]')) { const a = document.activeElement, c = document.getElementById(e.id + '-country'); const now = e.value + ' [country=' + (c?.textContent || '').trim().slice(0, 30) + (c?.getAttribute('aria-expanded') === 'true' ? ' OPEN' : '') + ' focus=' + (a?.id || a?.getAttribute?.('placeholder') || a?.tagName) + ']';
  if (e.__jpLast !== now) { e.__jpLast = now; e.dataset.jpHist = ((e.dataset.jpHist || '') + ' | ' + Math.round(performance.now()) + 'ms ' + now).slice(-1500); } } }, 50);
`);
// Temporary (a form whose CV slot is not found): the form's words, buttons and file inputs in the handoff artifact.
let page = fs.readFileSync(live, 'utf8');
const after = "fields.push(...safe(() => globalThis.__jobadabraFillKit.choicesNow(), []));";
if (!page.includes(after)) throw new Error('live.mjs changed: ' + after);
page = page.replace(after, after + " fields.push({type: 'probe', files: [...document.querySelectorAll('input[type=file]')].map(f => (f.parentElement?.parentElement?.outerHTML || '').slice(0, 600)), frames: [...document.querySelectorAll('iframe')].map(f => (f.src || '').slice(0, 120)), form: (document.querySelector('[role=dialog] form, form')?.innerText || '').slice(-1800), drop: [...document.querySelectorAll('[class*=drop i], [class*=upload i], [class*=resume i], [class*=attach i]')].slice(0, 6).map(e => e.outerHTML.slice(0, 500).split(String.fromCharCode(34)).join(String.fromCharCode(39))), buttons: [...document.querySelectorAll('button, [role=button]')].map(b => (b.innerText || b.getAttribute('aria-label') || '').trim()).filter(Boolean).slice(0, 60)});");
fs.writeFileSync(live, page);
// Temporary probe: the sending button's own state and the page's button list.
let gate = fs.readFileSync(live, 'utf8');
const mark = "fields.push({type: 'probe', files:";
if (!gate.includes(mark)) throw new Error('live.mjs changed: ' + mark);
gate = gate.replace(mark, "{ const t = el => String(el.tagName === 'INPUT' ? el.value : el.textContent || '').replace(/\\s+/g, ' ').trim(); const shownEls = [...document.querySelectorAll('button, input[type=submit], [role=button], a')].filter(el => el.getClientRects().length && !el.closest('[id^=jobadabra]')); const words = [...new Set(shownEls.map(t).filter(w => w && w.length <= 40))]; const hits = shownEls.filter(el => /submit/i.test(t(el))); const b = hits[0]; const y = window.scrollY; b?.scrollIntoView({block: 'center', behavior: 'instant'}); const r = b?.getBoundingClientRect(), top = r && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); window.scrollTo(0, y); fields.push({type: 'gate', buttons: words.length, at: words.findIndex(w => /submit/i.test(w)), words, hits: hits.length, disabled: !!b?.disabled, aria: b?.getAttribute('aria-disabled'), onTop: top === b || !!b?.contains(top), over: (top?.outerHTML || '').slice(0, 200), rect: r && [r.left, r.top, r.width, r.height].map(Math.round), view: [innerWidth, innerHeight], doc: document.documentElement.scrollHeight, vis: document.visibilityState}); } " + mark);
fs.writeFileSync(live, gate);
