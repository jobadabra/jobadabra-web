// The phone's page of one filled form that is open on our servers (api/ready-phone.js): the questions as a list, the live page, the person's own Send, and what became of it.
// Owner, 23 Dec 2026: "Yes, with the 3 changes" on the pictures. The form lives in our server's browser; this page draws what that browser says and hands over what the person does (jobadabra desktop/ready-fill/live.mjs, live-fields.mjs).
// Invariants: Send goes only from the person's press on it, once per state `idle`; "Sent" is shown only for a confirmed press; a word this page does not know is "Not confirmed yet", never "sent" or "press again";
//   no answer is stored on the phone or written to a log (what was typed stays in this page's memory, to be read back if the computer takes the job). Guard: test/unit/website/ready-form.test.js.
const APP = 'jobadabra-form://open#';   // the iPhone app (jobadabra-phone): it opens the same link and carries the form over the phone's mobile data
const API = '/api/ready/phone/', CHECK_MS = 120_000, REST_MS = 20_000, CALM_MS = 300;   // CALM_MS: an answer is handed over by the tap on the next thing, so nothing moves until that tap is over
const AGAIN = new Set(['', 'not_a_button', 'not_pressed', 'reserve_failed', 'not_taken']);

/** Pure: which screen the person sees. s: {link: 'closed'|'connecting'|'open'|'offline', form: {held, check}, press: {state, reason, confirmed}, said, fields: [] | null, needs: {left} | null, checkRefused}. */
export function screenOf({link, form = {}, press = {}, said = '', fields = null, needs = null, checkRefused = false}) {
  const state = ['idle', 'asking', 'sent', 'refused'].includes(press.state) ? press.state : 'sent', reason = press.reason || '';
  if (state === 'sent' && press.confirmed) return 'sent';
  if (said === 'sent') return 'said-sent';
  if (said === 'not_sent') return 'said-not';
  const check = form.held && form.check === true, open = link === 'offline' ? 'offline' : link === 'open' && fields && needs ? 'form' : 'opening';
  // While a site's check stands it is all the person sees, also after a Send nobody confirmed (owner, 22 Dec 2026, A148): the page goes on once it is solved.
  if (check && (state === 'idle' || (state === 'sent' && reason))) return checkRefused ? 'check-refused' : open;
  if (form.held && (state === 'asking' || (state === 'sent' && !reason))) return 'sending';
  if (state === 'sent' || state === 'asking') return 'unsure';
  if (state === 'refused') return reason === 'blocked_status' ? 'refused' : reason === 'attempt_already_reserved' ? 'unsure' : 'computer';
  if (!form.held) return 'ended';
  return AGAIN.has(reason) ? open : 'computer';
}
/** Pure: an answer as the person reads it; '' while there is none, also for a box nobody ticked: it may be a consent. */
export const words = field => (field.type === 'choice' || field.type === 'list' ? field.options.find(option => option.value === field.value)?.text : field.type === 'tick' ? (field.value === 'yes' ? 'Yes' : '') : field.value) || (field.type === 'page' && field.filled ? 'Filled in' : '');

/** Pure: the closing words when the person's computer has taken the job. `typed`: what they changed on this page, [{label, words}]: it may not have reached the computer, so it is said and listed. */
export const takenWords = typed => ({title: 'Your computer has this job now', rows: typed.map(each => `${each.label}: ${each.words || 'cleared'}`),
  text: typed.length ? 'This page is closed. What you typed here may not be on your computer, so check these there:' : 'This page is closed. Finish the application on your computer.'});

/** Pure: may Send be pressed? Only on an open form that answers, with nothing left, no check standing and nothing under way. */
export const maySend = s => screenOf(s) === 'form' && s.press.state === 'idle' && !s.form.check && leftIn(s) === 0 && !s.saving?.size;

const el = (tag, className = '', text = '') => Object.assign(document.createElement(tag), {className, textContent: text});
const button = (text, onclick, className = 'btn') => Object.assign(el('button', className, text), {type: 'button', onclick});

// Why (24 Dec 2026, on the owner's iPhone): every saved answer rebuilt the list, so what the person had just tapped was gone before the tap counted, and an open list of choices could close.
/** Makes `box` show `fresh` and keeps every element that stays, so a tap, an open list and the keyboard live through it. `busy`: the box being typed in, whose words are left alone. */
function settle(box, fresh, busy = null) {
  const keyed = nodes => { const seen = {}; return new Map([...nodes].map(node => { const name = node.dataset?.id || `${node.nodeName}.${node.dataset ? node.className : ''}`; seen[name] = (seen[name] || 0) + 1; return [`${node.nodeName} ${name} ${seen[name]}`, node]; })); };
  const old = keyed(box.childNodes), next = keyed(fresh);
  for (const [key, node] of old) if (!next.has(key)) node.remove();
  let at = box.firstChild;
  for (const [key, node] of next) {
    const kept = old.get(key);
    if (!kept) { box.insertBefore(node, at); continue; }
    if (kept === at) at = at.nextSibling; else box.insertBefore(kept, at);
    if (kept.nodeType !== 1) { if (kept.nodeValue !== node.nodeValue) kept.nodeValue = node.nodeValue; continue; }
    for (const {name} of [...kept.attributes]) if (!node.hasAttribute(name)) kept.removeAttribute(name);
    for (const {name, value} of node.attributes) if (kept.getAttribute(name) !== value) kept.setAttribute(name, value);
    const now = {value: node.value, checked: node.checked};   // read first: its options move into the kept list
    settle(kept, node.childNodes, busy);
    Object.assign(kept, {onclick: node.onclick, onchange: node.onchange});
    if (kept !== busy) for (const name of ['checked', 'value']) if (now[name] !== undefined && kept[name] !== now[name]) kept[name] = now[name];
  }
}

/** Pure: how large the page's picture stands in a view `width` wide so that `area` (its x and w as shares of the page) fills it, and how far left it moves. No area: the whole page. */
export function fitted(area, width) {
  if (!area?.w) return {zoom: 1, panX: 0};
  const w = Math.min(1, area.w + 0.03), zoom = Math.min(6, 1 / w), panX = -(area.x - 0.015) * width * zoom;
  return {zoom, panX: Math.max(width - width * zoom, Math.min(0, panX))};
}

/** Pure: how many questions still need the person's answer. */
export const leftIn = s => Math.max(s.needs?.left.length || 0, (s.fields || []).filter(field => field.left).length);
/** Pure: has the site's check refused our server? No such word comes from there: it still stands CHECK_MS after the person could turn to it (nothing left to answer), they worked on it, and rested. */
export const refusedCheck = (s, now) => !!s.form.check && !s.checkRefused && !leftIn(s) && !!s.checkFrom && s.touched > s.checkFrom && now - s.checkFrom > CHECK_MS && now - s.touched > REST_MS;

function start(app) {
  const link = /^#([\w-]{43})$/.exec(location.hash)?.[1] || '';
  const s = {link: 'closed', form: {}, press: {}, said: '', fields: null, needs: null, saving: new Map(), typed: new Map(), failed: new Set(), editing: new Set(), title: '', company: '', checkRefused: false, checkFrom: 0, touched: 0, image: '', frame: null, area: null, page: false, sheet: null, zoom: 1, panX: 0};
  let socket = null, tries = 0, drawn = '', calm = 0, busy = null;
  const ask = async (path, body) => {
    try {
      const reply = await fetch(API + path, body ? {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)} : {});
      return {status: reply.status, ...(await reply.json().catch(() => ({})))};
    } catch { return {status: 0}; }
  };
  const send = message => { if (socket?.readyState === 1) { socket.send(JSON.stringify(message)); return true; } return false; };
  const take = reply => { Object.assign(s, {title: reply.title || s.title, company: reply.company || s.company, form: reply.form, press: reply.press, said: reply.said}); };

  const full = (mark, tone, title, text, ...buttons) => {
    const mid = el('div', 'mid'); mid.append(el('div', `ic ${tone}`, mark), el('h1', '', title), el('p', '', text), ...buttons);
    app.replaceChildren(...(s.title ? [head()] : []), mid);
  };
  const head = () => {
    const top = el('div', 'top'), until = screenOf(s) === 'form' && s.form.until ? new Date(s.form.until).toLocaleString([], {weekday: 'short', hour: '2-digit', minute: '2-digit'}) : '';
    top.append(el('b', '', s.title), el('span', '', [s.company, until && `open until ${until}`].filter(Boolean).join(' · ')));
    return top;
  };
  const noLink = () => full('!', '', 'This link no longer works', link ? 'It was opened on another phone, or the form is no longer open. We can send a new link to your own e-mail.' : 'Open it again from the e-mail we sent you.', ...(link ? [button('Send me a new link', async event => {
    event.target.disabled = true;
    const done = await ask('again', {link});
    if (done.ok) full('✓', 'good', 'Check your e-mail', 'If the form is still open, a new link is on its way.'); else event.target.disabled = false;
  })] : []));
  const answer = async (event, sent) => { event.target.disabled = true; const done = await ask('said', {sent}); if (done.ok) s.said = sent ? 'sent' : 'not_sent'; draw(true); };
  const SCREENS = {
    sent: () => full('✓', 'good', 'Sent', s.press.at ? `The site received it at ${new Date(s.press.at).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})}.` : 'The site received it.'),
    'said-sent': () => full('✓', 'good', 'Sent', 'You said it was sent.'),
    'said-not': () => full('!', '', 'Not sent', 'Open Jobadabra on your computer to finish this application.'),
    unsure: () => full('!', '', s.press.reason === 'form_open' ? 'The site still asks something' : 'Not confirmed yet', 'No confirmation came. Check the employer’s e-mail or portal, and do not send it again until you know.',
      ...(s.press.state === 'sent' ? [button('Yes, it was sent', event => answer(event, true)), button('No, it wasn’t', event => answer(event, false), 'btn line')] : [])),
    sending: () => full('…', '', 'Sending your application', 'Waiting for the site’s answer'),
    'check-refused': () => full('×', 'bad', 'This site’s robot check refused our server', `${s.press.state === 'idle' ? 'Nothing was sent. ' : ''}Your answers are kept. Open Jobadabra on your computer to finish this application.`, button('Open the page', () => { s.checkRefused = false; s.checkFrom = Date.now(); s.page = true; draw(true); send({t: 'look'}); }, 'btn line')),
    refused: () => full('×', 'bad', 'The site did not accept this application', 'Your answers are kept. Open Jobadabra on your computer to finish this application.'),
    computer: () => full('!', '', 'This form can’t be sent from our servers', 'Your answers are kept. Open Jobadabra on your computer to finish this application.'),
    ended: () => {
      if (!s.form.taken) return full('!', '', 'This form is no longer open on our servers', 'Open Jobadabra on your computer to finish this application.');
      const said = takenWords([...s.typed.values()]);
      return full('!', '', said.title, said.text, ...said.rows.map(row => el('p', 'typed', row)));
    },
    offline: () => full('!', '', 'No connection', 'Check your internet. Jobadabra connects again by itself.'),
    opening: () => full('…', '', 'Opening the page', 'Nothing is sent until you press Send.'),
    form,
  };

  const setValue = (field, value) => { if (value === field.value) return; s.typed.set(field.id, {label: field.label, words: words({...field, value})}); s.failed.delete(field.id); if (send({t: 'set', id: field.id, value})) s.saving.set(field.id, value); else s.failed.add(field.id); calm = Date.now() + CALM_MS; setTimeout(() => draw(true), CALM_MS); };
  function control(field) {
    const box = el('div', `field${field.left ? ' left' : ''}`), id = `f-${field.id}`, value = s.saving.get(field.id) ?? field.value;
    box.dataset.id = field.id;
    const label = Object.assign(el(field.type === 'choice' ? 'div' : 'label', 'label', field.label || 'Question'), {htmlFor: id});
    if (field.type === 'choice') {
      box.append(label, ...field.options.map(option => { const pick = el('label', 'pick'), input = Object.assign(el('input'), {type: 'radio', name: id, checked: option.value === value, onchange: () => setValue(field, option.value)}); pick.append(input, option.text); return pick; }));
      box.role = 'radiogroup'; box.ariaLabel = field.label;
    } else if (field.type === 'tick') {
      const pick = el('label', 'pick'); pick.append(Object.assign(el('input'), {id, type: 'checkbox', checked: value === 'yes', onchange: event => setValue(field, event.target.checked ? 'yes' : '')}), field.label || 'Question'); box.append(pick);
    } else if (field.type === 'page') box.append(label, Object.assign(button(field.value || 'Answer it in the page', () => { s.page = true; draw(true); }, 'inpage'), {id}));
    else if (field.type === 'list') {
      const list = Object.assign(el('select'), {id, onchange: event => setValue(field, event.target.value)});
      list.append(...field.options.map(option => Object.assign(el('option', '', option.text || 'Choose'), {value: option.value}))); list.value = value; box.append(label, list);
    } else box.append(label, Object.assign(el(field.type === 'long' ? 'textarea' : 'input'), {id, value, ...(field.type === 'long' ? {} : {type: field.type}), ...(field.type === 'number' ? {step: 'any'} : {}), autocomplete: 'off', placeholder: 'Type your answer', onchange: event => setValue(field, event.target.value)}));
    if (s.saving.has(field.id)) box.append(el('p', 'say', 'Saving…'));
    else if (s.failed.has(field.id)) box.append(el('p', 'say bad', 'This answer did not go in. Open the page to type it there.'));
    return box;
  }
  function form() {
    const mine = s.fields.filter(field => field.left || s.editing.has(field.id) || s.saving.has(field.id) || s.failed.has(field.id)), rest = s.fields.filter(field => !mine.includes(field)), count = leftIn(s);
    for (const field of mine) s.editing.add(field.id);   // a question stays in its place once the person has it in hand
    const live = button('', () => { s.page = true; draw(true); }, 'live'), image = Object.assign(el('img', 'shot'), {src: s.image, alt: 'The page, live'});
    live.append(image, el('i', '', 'Open the page'));
    const fit = fitted(s.area, Math.min(innerWidth, 560)); image.style.width = `${Math.min(innerWidth, 560) * fit.zoom}px`; image.style.transform = `translateX(${fit.panX}px)`;
    const body = el('div', 'body'), foot = el('div', 'foot'), ready = maySend(s);
    if (count || !s.form.check) body.append(el('h2', count ? 'warn' : 'good', count ? `${count} ${count === 1 ? 'question' : 'questions'} left` : 'Ready to send'));
    if (s.form.paused) body.append(el('p', 'say', 'Sending is paused for a moment. Your form is safe and nothing was sent. Try again later.'), el('p'));
    else if (s.press.reason && s.press.state === 'idle') body.append(el('p', 'say bad', s.press.reason === 'not_taken' ? 'The site still asks something. Nothing was sent yet.' : s.press.reason === 'reserve_failed' ? 'Our server did not answer. Press Send again.' : 'Nothing was sent yet. Press Send again.'), el('p'));
    body.append(...mine.map(control));
    const filled = rest.filter(words), empty = rest.filter(field => !words(field));
    const line = field => { const row = button('', () => { s.editing.add(field.id); draw(true); document.getElementById(`f-${field.id}`)?.focus(); }, 'row'); row.dataset.id = field.id; row.append(el('span', '', field.label || 'Question'), el('b', '', words(field))); return row; };
    if (filled.length) body.append(el('h2', '', 'Filled in'), ...filled.map(line));
    if (empty.length) body.append(el('p'), el('h2', '', 'Not required'), ...empty.map(line));
    // The check comes last, just above Send: a solved one can expire while the person still types (owner, 23 Dec 2026).
    if (s.form.check) foot.append(el('h2', 'warn', 'Solve the check that you are human'), Object.assign(button('Solve the check', () => { s.page = true; draw(true); send({t: 'look'}); }, 'btn line'), {disabled: count > 0}), el('p'));
    foot.append(el('p', 'note', ready ? 'Read the answers, then press Send.' : s.saving.size ? 'Saving…' : count ? 'Answer the questions first.' : s.form.check ? 'Solve the check first.' : ''), Object.assign(button('Send', () => { if (maySend(s) && send({t: 'send'})) { s.press = {state: 'asking'}; draw(true); } }), {disabled: !ready}));
    settle(app, [head(), live, body, foot], busy);
  }

  // The live page, as large as the person wants it: a tap is a click, a finger up or down scrolls the page, a finger sideways moves the picture.
  function pageView() {
    const old = document.querySelector('.page');
    if (!s.page) { old?.remove(); return; }
    const active = s.needs?.active || '';
    if (old) { const type = old.querySelector('.type'); type.hidden = !active; type.querySelector('input').ariaLabel = type.querySelector('input').placeholder = active ? `Type into “${active}”` : ''; return; }
    const root = el('div', 'page'), bar = el('div', 'bar'), view = el('div', 'view'), image = Object.assign(el('img', 'shot'), {src: s.image, alt: 'The page, live', draggable: false});
    const place = () => { const least = Math.min(0, view.clientWidth - view.clientWidth * s.zoom); s.panX = Math.max(least, Math.min(0, s.panX)); image.style.width = `${view.clientWidth * s.zoom}px`; image.style.transform = `translateX(${s.panX}px)`; };
    const zoom = by => { const middle = (view.clientWidth / 2 - s.panX) / s.zoom, to = Math.max(1, Math.min(6, s.zoom * by)); s.panX = view.clientWidth / 2 - middle * to; s.zoom = to; place(); };
    bar.append(button('Back to the list', () => { s.page = false; draw(true); }, ''), Object.assign(button('−', () => zoom(1 / 1.5), ''), {ariaLabel: 'Smaller'}), Object.assign(button('+', () => zoom(1.5), ''), {ariaLabel: 'Larger'}));
    view.append(image);
    let from = null;
    const at = event => { const box = image.getBoundingClientRect(); return {x: (event.clientX - box.left) * (s.frame.w / box.width), y: (event.clientY - box.top) * (s.frame.h / box.height)}; };
    view.onpointerdown = event => { if (!s.frame || (from && event.pointerId !== from.id)) return; from = {id: event.pointerId, x: event.clientX, y: event.clientY, lastX: event.clientX, lastY: event.clientY, moved: false, frame: s.frame}; view.setPointerCapture(event.pointerId); };
    view.onpointermove = event => {
      if (!from || event.pointerId !== from.id) return;
      if (!from.moved && Math.hypot(event.clientX - from.x, event.clientY - from.y) < 8) return;
      from.moved = true;
      const dx = event.clientX - from.lastX, dy = event.clientY - from.lastY; from.lastX = event.clientX; from.lastY = event.clientY;
      if (Math.abs(dx) > Math.abs(dy)) { s.panX += dx; place(); } else if (dy) send({t: 'mouse', type: 'mouseWheel', ...at(event), deltaX: 0, deltaY: -dy * (s.frame.w / image.getBoundingClientRect().width)});
    };
    view.onpointercancel = () => { from = null; };
    view.onpointerup = event => {
      const was = from; from = null;
      if (!was || event.pointerId !== was.id || was.moved) return;
      s.touched = Date.now();
      const spot = {t: 'mouse', ...at(event), button: 'left', clickCount: 1};
      send({...spot, type: 'mousePressed', buttons: 1, sx: was.frame.sx, sy: was.frame.sy});   // where the picture stood under the finger: a page that has moved since takes nothing
      send({...spot, type: 'mouseReleased', buttons: 0});
    };
    const type = el('form', 'type'), words_ = Object.assign(el('input'), {autocomplete: 'off'});
    type.onsubmit = event => { event.preventDefault(); if (words_.value && send({t: 'paste', text: words_.value})) words_.value = ''; };
    type.append(words_, Object.assign(el('button', '', 'Type it'), {type: 'submit'})); type.hidden = true;
    root.append(bar, view, type); document.body.append(root); Object.assign(s, fitted(s.area, view.clientWidth)); place(); s.place = place; pageView();
  }
  function sheet() {
    document.querySelector('.sheet')?.remove();
    if (!s.sheet) return;
    const box = el('div', 'sheet'), close = () => { s.sheet = null; sheet(); };
    box.append(el('h2', '', s.sheet.label || 'Choose'), ...s.sheet.options.map(option => button(option.text, () => { if (option.id) send({t: 'choose', id: option.id, value: option.value}); close(); }, '')), button('Cancel', close, ''));
    document.body.append(box);
  }

  // Redrawn only when what it shows has changed, and never under the person's fingers: the box they type in keeps its words and its place.
  function draw(now = false) {
    const name = screenOf(s), shows = JSON.stringify([name, s.form, s.press, s.said, s.fields, s.area, s.needs?.left?.length, [...s.saving], [...s.failed], s.title]);
    if (name !== 'form') { s.page = s.page && name === 'opening'; s.sheet = null; sheet(); }
    pageView();
    if (!now && (shows === drawn || (name === 'form' && Date.now() < calm))) return;
    const box = document.activeElement?.closest?.('.field') ? document.activeElement : null, field = box && s.fields?.find(each => each.id === box.closest('.field').dataset.id);
    const typing = !!field && ['INPUT', 'TEXTAREA'].includes(box.tagName) && !['radio', 'checkbox'].includes(box.type) && box.value !== (s.saving.get(field.id) ?? field.value);
    if (!now && name === 'form' && typing) return;   // words not handed over yet: drawn once the box is left (its change event)
    if (typing && name !== 'form') s.typed.set(field.id, {label: field.label, words: words({...field, value: box.value})});   // the box goes with this redraw, and its words were not handed over yet
    busy = typing ? box : null;
    drawn = shows; SCREENS[name]();
  }
  const HEARD = {
    first: m => picture(m), frame: m => picture(m),
    needs: m => { s.needs = {left: m.left || [], active: m.active || ''}; },
    fields: m => { s.fields = m.fields || []; s.area = m.area || null; },
    look: m => { const width = document.querySelector('.view')?.clientWidth; if (width && m.w) { Object.assign(s, fitted({x: m.x - 0.02, w: Math.max(m.w + 0.04, 0.25)}, width)); s.place(); } },
    set: m => { s.saving.delete(m.id); if (!m.ok) s.failed.add(m.id); },
    press: m => { s.press = {state: m.state, reason: m.reason, confirmed: m.confirmed === true, at: m.at}; if (m.reason === 'reserve_failed') ask('form').then(reply => { if (reply.ok) { take(reply); draw(true); } }); },   // paused for everyone, or our server really did not answer
    check: m => { s.form = {...s.form, check: m.check === true}; if (!m.check) { s.checkFrom = 0; s.checkRefused = false; } },
    select: m => { s.sheet = {label: m.label, options: (m.options || []).filter(option => !option.disabled).map(option => ({id: m.id, value: option.value, text: option.text || option.label || option.value}))}; sheet(); },
    file: () => { s.sheet = {label: 'A file can only be added on your computer.', options: []}; sheet(); },
  };
  function picture(m) { s.image = `data:image/jpeg;base64,${m.data}`; s.frame = {w: m.w || 1280, h: m.h || 720, sx: m.sx, sy: m.sy}; for (const image of document.querySelectorAll('img.shot')) image.src = s.image; }
  // Why (24 Dec 2026, first run from Cloudflare): a phone can leave a dead connection standing without a close, and the picture then stood still for good. The live view answers every ping.
  let heard = 0;
  function alive() {
    const mine = socket, asked = Date.now();
    if (mine?.readyState !== 1 || document.hidden) return;
    send({t: 'ping', id: 1});
    setTimeout(() => { if (mine === socket && heard < asked) { const gone = mine.onclose; mine.onclose = null; mine.close(); gone(); } }, 6000);
  }
  setInterval(alive, 12_000);
  function connect() {
    if (socket || !s.form.held || ['sent', 'said-sent', 'said-not'].includes(screenOf(s))) return;
    s.link = tries ? s.link : 'connecting';
    const mine = socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${API}live`);
    mine.onopen = () => { tries = 0; s.link = 'open'; s.fields = s.needs = null; s.saving.clear(); send({t: 'fields'}); draw(); };
    mine.onmessage = event => { heard = Date.now(); let m; try { m = JSON.parse(event.data); } catch { return; } if (Object.hasOwn(HEARD, m.kind)) { HEARD[m.kind](m); draw(); } };
    mine.onclose = async () => {
      if (socket !== mine) return;
      socket = null; for (const id of s.saving.keys()) s.failed.add(id); s.saving.clear();
      const reply = await ask('form');
      if (reply.ok) take(reply); else if (reply.status === 410) { drawn = ''; return noLink(); }
      s.link = 'offline'; tries++; draw(true);
      setTimeout(connect, Math.min(15_000, 1000 * 2 ** Math.min(tries, 4)));
      return undefined;
    };
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { connect(); alive(); } });
  document.addEventListener('focusout', () => setTimeout(() => draw(), 0));
  let looks = 0;
  setInterval(async () => {
    // every 15 s on an open form: the computer may have taken the job while our server's page still answers
    if (!document.hidden && s.form.held && screenOf(s) === 'form' && ++looks % 3 === 0) { const reply = await ask('form'); if (reply.ok && !reply.form.held) { take(reply); draw(true); socket?.close(); } }
    if (s.form.check && (leftIn(s) || !s.checkFrom)) s.checkFrom = leftIn(s) ? 0 : Date.now();
    if (refusedCheck(s, Date.now())) { s.checkRefused = true; s.page = false; draw(true); }
    if (!document.hidden && screenOf(s) === 'sending') { const reply = await ask('form'); if (reply.ok && socket?.readyState !== 1) { take(reply); draw(); } }
  }, 5000);

  const opened = reply => { history.replaceState(null, '', location.pathname); take(reply); draw(true); connect(); };
  const landing = () => full('J', '', 'Your form is ready to check', 'It is open on our servers. Nothing is sent until you press Send.', button('Open the form', async event => {
    event.target.disabled = true;
    const reply = await ask('open', {link});
    if (reply.ok) return opened(reply);
    if (reply.status === 410) return noLink();
    event.target.disabled = false;
    return undefined;
  }));
  // The link opens once, so the app has to be offered before the page opens it here.
  const offerApp = async open => { if (/iPhone/.test(navigator.userAgent) && (await ask('app')).ok && open.isConnected && !open.disabled) open.after(button('Open in the Jobadabra app', () => { location.href = APP + link; }, 'btn line')); };
  if (link) { landing(); offerApp(app.querySelector('.btn')); } else ask('form').then(reply => (reply.ok ? opened(reply) : reply.status === 0 ? full('!', '', 'No connection', 'Check your internet, then open this page again.') : noLink()));
}
if (typeof document !== 'undefined' && document.getElementById('app')) start(document.getElementById('app'));
