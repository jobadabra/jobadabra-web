// One story of the series as an HTML page of 1080x1920. Pure: an episode in, HTML out; tools/stories.mjs turns it into a picture and lays the app clip into its window.
// A story with a clip leaves a see-through window (`hole`) where the clip plays; everything around it is painted by the window's own shadow, so the corners are round without a mask.
// Invariant: nothing to read in the top 250 px and the bottom 340 px, where Instagram draws the account name and the reply bar.
export const WIDTH = 1080, HEIGHT = 1920, SAFE_TOP = 262, SAFE_BOTTOM = 1580;
const FONTS = 'https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;800&family=Instrument+Serif:ital@1&display=block';
const TONES = {
  yellow: {bg: '#ffcc33', ink: '#14110c', muted: '#3d3420', accent: '#14110c', chip: '#14110c', onChip: '#ffcc33', card: '#14110c', onCard: '#f4efe4', line: 'rgba(20,17,12,.28)'},
  dark: {bg: '#0b1016', ink: '#f1f3f5', muted: '#a3b0be', accent: '#ffcc33', chip: '#ffcc33', onChip: '#14110c', card: '#17212c', onCard: '#f1f3f5', line: '#2a3a4c'},
};
const esc = text => String(text ?? '').replace(/[&<>"]/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[char]));
const accent = text => esc(text).replace(/\*([^*]+)\*/g, '<em>$1</em>');

/** Where the clip's window sits: {x, y, w, h}. A story with step chips keeps room for them under a smaller window. */
export function hole(episode) {
  const w = episode.steps ? 880 : 960, h = w * 3 / 4, bottom = episode.steps ? SAFE_BOTTOM - 96 : SAFE_BOTTOM - 16;
  return {x: (WIDTH - w) / 2, y: bottom - h, w, h};
}

/** The page of one episode; `number` counts from 1, `step` is the chip that is lit in a story with steps, `logo` an image address. */
export function frameHtml(episode, {number, of, step = 0, logo}) {
  const tone = TONES[episode.tone], box = hole(episode), clip = Boolean(episode.cuts);
  const chips = episode.steps ? `<ol class="steps" style="top:${box.y + box.h + 28}px">${episode.steps.map((name, at) => `<li${at === step ? ' class="on"' : ''}><b>${at + 1}</b>${esc(name)}</li>`).join('')}</ol>` : '';
  const still = episode.cards ? `<section class="still"><div class="job"><b>${esc(episode.job.score)}</b><div><h3>${esc(episode.job.title)}</h3><p>${esc(episode.job.place)}</p></div></div>
${episode.cards.map(([title, text]) => `<div class="card"><i>✓</i><div><h3>${esc(title)}</h3><p>${esc(text)}</p></div></div>`).join('')}<p class="ready">Ready for you to read</p></section>` : '';
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><link rel="stylesheet" href="${FONTS}"><style>
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:${WIDTH}px;height:${HEIGHT}px;overflow:hidden;background:${clip ? 'transparent' : tone.bg};color:${tone.ink};font:500 38px/1.3 Geist,Helvetica,Arial,sans-serif}
.hole{position:absolute;left:${box.x}px;top:${box.y}px;width:${box.w}px;height:${box.h}px;border-radius:30px;box-shadow:0 0 0 3000px ${tone.bg};outline:3px solid ${tone.line};outline-offset:-1px}
header{position:absolute;left:60px;right:60px;top:${SAFE_TOP}px;display:flex;align-items:center;gap:20px;font:600 38px/1 Geist,Helvetica,Arial,sans-serif}
header img{width:68px;height:68px;border-radius:16px}header span{margin-left:auto;background:${tone.chip};color:${tone.onChip};border-radius:99px;padding:16px 28px;font-size:30px}
.words{position:absolute;left:60px;right:60px;top:${SAFE_TOP + 112}px}
.tag{font:600 27px/1 Geist,Helvetica,Arial,sans-serif;letter-spacing:.16em;text-transform:uppercase;color:${tone.accent};opacity:.9}
h1{margin-top:22px;font:800 90px/1.02 Geist,Helvetica,Arial,sans-serif;letter-spacing:-.04em}
h1 em{font:italic 400 100px/1 "Instrument Serif",Georgia,serif;letter-spacing:-.02em;color:${tone.accent};white-space:nowrap}
.sub{margin-top:26px;color:${tone.muted};max-width:940px}
.steps{position:absolute;left:${box.x}px;width:${box.w}px;display:flex;gap:14px;list-style:none}
.steps li{flex:1;display:flex;align-items:center;justify-content:center;gap:12px;height:68px;border-radius:99px;border:3px solid ${tone.line};font:600 30px/1 Geist,Helvetica,Arial,sans-serif;opacity:.55}
.steps li b{font-weight:800}.steps .on{background:${tone.chip};color:${tone.onChip};border-color:${tone.chip};opacity:1}
.still{position:absolute;left:60px;right:60px;bottom:${HEIGHT - SAFE_BOTTOM + 16}px;background:${tone.card};color:${tone.onCard};border-radius:30px;padding:38px}
.still h3{font:600 40px/1.15 Geist,Helvetica,Arial,sans-serif}.still p{font-size:31px;opacity:.72;margin-top:6px}
.job{display:flex;align-items:center;gap:26px;padding-bottom:32px;margin-bottom:26px;border-bottom:2px solid rgba(255,255,255,.14)}
.job b{flex:none;width:104px;height:104px;border-radius:50%;border:6px solid #ffcc33;color:#ffcc33;text-align:center;font:800 44px/92px Geist,Helvetica,Arial,sans-serif}
.card{display:flex;align-items:center;gap:26px;background:rgba(255,255,255,.07);border-radius:20px;padding:26px 28px;margin-bottom:16px}
.card i{flex:none;width:56px;height:56px;border-radius:50%;background:#ffcc33;color:#14110c;text-align:center;font:800 32px/56px Geist,Helvetica,Arial,sans-serif;font-style:normal}
.still .ready{margin-top:26px;color:#ffcc33;opacity:1;font-weight:600}
</style></head><body>${clip ? '<div class="hole"></div>' : ''}
<header><img src="${esc(logo)}" alt="">Jobadabra<span>${number} / ${of}</span></header>
<div class="words"><p class="tag">${esc(episode.tag)}</p><h1>${accent(episode.head)}</h1><p class="sub">${esc(episode.sub)}</p></div>
${chips}${still}</body></html>`;
}
