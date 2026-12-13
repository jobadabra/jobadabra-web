// The Instagram story of a stable release, as one HTML page of 1080x1920 (shared/release-story.js turns it into a JPEG with Cloudflare's browser). Pure: the same data as the "What's new" mail in, HTML out.
// The three changes are the mail's own top three (shared/mail-release.js highlightsOf), so the story and the mail never disagree.
// Invariant: nothing to read in the top 250 px and the bottom 340 px, where Instagram draws the account name and the reply bar. Guard: test/unit/shared/story-image.test.js.
import {esc, SITE} from './mail-frame.js';
import {DARK as C} from './mail-palette.js';
import {highlightsOf} from './mail-release.js';

export const WIDTH = 1080, HEIGHT = 1920;
const FONTS = 'https://fonts.googleapis.com/css2?family=Geist:wght@400;500&family=Geist+Mono:wght@500;600&family=Space+Grotesk:wght@600&display=block';
const plain = text => String(text ?? '').replace(/\*([^*]+)\*/g, '$1');

/** Cuts a text at the last whole word that fits `max` characters, with an ellipsis; a text that fits is kept as it is. */
export function fit(text, max) {
  const whole = plain(text).trim();
  if (whole.length <= max) return whole;
  const cut = whole.slice(0, max - 1), at = cut.lastIndexOf(' ');
  return `${(at > max / 2 ? cut.slice(0, at) : cut).replace(/[\s,.;:]+$/, '')}…`;
}

const change = item => `<li><span class="tile">${esc(item.emoji || '✨')}</span><div><h2>${esc(fit(item.title, 34))}</h2><p>${esc(fit(item.text, 104))}</p></div></li>`;

/** The story page of a release ({version, sections, highlights}), or '' when the release has no change to show. */
export function storyHtml({version, sections = [], highlights = []} = {}) {
  const top = highlightsOf(sections, highlights);
  if (!top.length) return '';
  const flaps = [...String(version)].map(char => `<b${char === '.' ? ' class="dot"' : ''}>${esc(char)}</b>`).join('');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><link rel="stylesheet" href="${FONTS}"><style>
*{box-sizing:border-box;margin:0;padding:0}
body{width:${WIDTH}px;height:${HEIGHT}px;overflow:hidden;background:radial-gradient(1100px 760px at 88% 4%,${C.soft},transparent 70%),${C.bg};color:${C.ink};font:400 35px/1.42 Geist,"Segoe UI",Helvetica,Arial,sans-serif}
main{position:absolute;inset:262px 84px 350px;display:flex;flex-direction:column;justify-content:space-between}
.brand{display:flex;align-items:center;gap:22px;font:500 40px/1 Geist,Helvetica,Arial,sans-serif}.brand img{width:76px;height:76px}
h1{font:600 116px/1 "Space Grotesk",Geist,Helvetica,Arial,sans-serif;letter-spacing:-.04em}
.version{display:flex;gap:10px;margin-top:34px}
.version b{min-width:78px;padding:0 14px;height:104px;border-radius:12px;border:2px solid ${C.line};text-align:center;color:${C.fill};font:600 66px/100px "Geist Mono",Menlo,monospace;background:linear-gradient(180deg,transparent 49.2%,${C.bg} 49.2% 51.2%,transparent 51.2%),${C.quiet}}
.version .dot{min-width:0;padding:0 2px;border:0;background:none}
ul{list-style:none;border-top:2px solid ${C.line}}
li{display:flex;gap:34px;padding:38px 0;border-bottom:2px solid ${C.line}}
.tile{flex:none;width:92px;height:92px;border-radius:22px;background:${C.soft};text-align:center;font-size:48px;line-height:92px}
h2{font:600 47px/1.12 "Space Grotesk",Geist,Helvetica,Arial,sans-serif;letter-spacing:-.02em;margin-bottom:10px}
li p{color:${C.muted}}
.site{align-self:flex-start;background:${C.fill};color:${C.onFill};border-radius:99px;padding:24px 42px;font:500 38px/1 Geist,Helvetica,Arial,sans-serif}
</style></head><body><main><div class="brand"><img src="${SITE}/images/logo-512.png" alt="">Jobadabra</div>
<div><h1>What’s new</h1><div class="version">${flaps}</div></div>
<ul>${top.map(change).join('')}</ul><div class="site">jobadabra.top</div></main></body></html>`;
}
