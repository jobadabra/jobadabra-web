// Turns the Telegram HTML the engine already builds (src/tgcard.py) into a safe e-mail body: only b, i, u, s, code, pre and https links survive, everything else is escaped text.
// This is how every Telegram message gets an e-mail form without a second layout. Guard: test/unit/api/account-email.test.js.
const esc = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unescape = text => String(text).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&');
const TAG = /<(\/?)(b|strong|i|em|u|s|code|pre|a)(\s[^>]*)?>/gi;
const HREF = /href="(https:\/\/[^"\s<>]{1,500})"/i;

export const MAX_HTML = 20000;

// -> {html, text}. Telegram's own entities (&amp; &lt; &gt;) stay as they are; a tag outside the list is shown as text, never run.
export function fromTelegram(source) {
  const input = String(source || '').slice(0, MAX_HTML);
  let html = '', text = '', last = 0, href = null;
  const stack = [];
  const plain = chunk => { html += esc(unescape(chunk)).replace(/\n/g, '<br>'); text += unescape(chunk); };
  for (const m of input.matchAll(TAG)) {
    plain(input.slice(last, m.index)); last = m.index + m[0].length;
    const [, closing, name, attrs] = m, tag = name.toLowerCase();
    if (tag === 'a') {
      if (closing) { if (href) { html += '</a>'; text += ` (${href})`; href = null; } continue; }
      const url = HREF.exec(attrs || '')?.[1];
      if (url) { href = unescape(url); html += `<a href="${esc(href)}">`; }
      continue;
    }
    if (closing) { if (stack.at(-1) === tag) { stack.pop(); html += `</${tag}>`; } } else { stack.push(tag); html += `<${tag}>`; }
  }
  plain(input.slice(last));
  if (href) html += '</a>';
  while (stack.length) html += `</${stack.pop()}>`;
  return {html: listed(html), text: text.trim()};
}

// Why (owner, 18 Dec 2026, via coordinator 27, of the "applications are waiting for you" e-mail: "this email the same"): a run of lines that start with "• " (the app's grouped
// message, jobadabra lib/waiting-groups.js) is a real list in the e-mail, not text with line breaks; a blank line right after a list is the list's own spacing.
const BULLET = '• ', OWN_TAG = /<(\/?)(?:b|strong|i|em|u|s|code|pre|a)\b[^>]*>/gi;
// How many tags a line leaves open (negative: it closes earlier ones). A bullet line is a list item only with no tag open from earlier lines and its own tags closed (Claude
// review on #764: a <pre> or a bold run across lines must never get list tags inside it).
const openAfter = line => [...line.matchAll(OWN_TAG)].reduce((open, tag) => open + (tag[1] ? -1 : 1), 0);
function listed(html) {
  const lines = html.split('<br>'), blocks = [];
  let open = 0;
  for (const line of lines) {
    const item = open === 0 && line.startsWith(BULLET) && openAfter(line) === 0;
    open = Math.max(0, open + openAfter(line));
    if (item) { const last = blocks.at(-1); if (Array.isArray(last)) last.push(line.slice(BULLET.length)); else blocks.push([line.slice(BULLET.length)]); }
    else blocks.push(line);
  }
  let out = '', after = '';
  for (const block of blocks) {
    if (Array.isArray(block)) { out += `<ul>${block.map(item => `<li>${item}</li>`).join('')}</ul>`; after = 'list'; continue; }
    if (after === 'list' && block === '') { after = 'gap'; continue; }
    out += (after === 'text' ? '<br>' : '') + block;
    after = 'text';
  }
  return out;
}
