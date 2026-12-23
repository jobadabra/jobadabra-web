// The Applications card on /admin/growth/app as graphs: how far each way of applying gets, how the applications ended, why they stopped, and sends per form system. The table is behind "Show table".
// Why (owner, 21 Dec 2026, on the table of #773: "let's make the data to be displayed/visualised more as graphs than raw text/ table"). The numbers are shared/application-funnel.js, the charts admin/viz.js.
// Guard: test/unit/admin/application-charts.test.js.
import {ENDS, MODES, entry, funnelOf} from '../shared/application-funnel.js';
import {esc} from '../shared/html.js';
import {bars, figure, stacks} from './viz.js';

// The app's reason words that do not read by themselves; any other one is shown as it is, without its dashes.
const WORDS = {'captcha-runtime': 'a CAPTCHA', 'captcha-preflight': 'a CAPTCHA', 'sign-in-required': 'a sign-in', account: 'an account', 'required-question': 'a required question', file: 'a file', consent: 'a consent box', letter: 'the cover letter',
  password: 'a password', 'no-form': 'no form found', 'submission-outcome-unknown': 'not known if it was sent', 'check-unsure': 'the form check was not sure', 'by-email': 'asks for an email'};
const plain = word => (Object.hasOwn(WORDS, word) ? WORDS[word] : word.replace(/-/g, ' '));
const upper = words => words.charAt(0).toUpperCase() + words.slice(1);
const share = (n, of) => (of ? `${Math.round(100 * n / of)}%` : '0%');
const total = (modes, key) => modes.reduce((sum, mode) => sum + mode[key], 0);

/** The styles of this card, beside VIZ_STYLE. */
export const APPLICATIONS_STYLE = `.ap-modes{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px 28px}.ap-two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 28px}
.ap-modes h3,.ap-two h3{font-size:13.5px;margin:18px 0 0}.ap-modes .vz-bars{grid-template-columns:56px 1fr auto}.ap-modes .vz-row{grid-column:1 / -1;min-height:28px;padding:2px 0}
.ap-modes .vz-row>.vz-label,.ap-modes .vz-row>.vz-track,.ap-modes .vz-row>.vz-val{grid-row:1;grid-column:auto}@media(max-width:1000px){.ap-modes{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:700px){.ap-modes,.ap-two{grid-template-columns:minmax(0,1fr)}}`;

const STEPS = [['started', 'Started'], ['filled', 'Filled'], ['ready', 'Ready'], ['sent', 'Sent']];
function funnel(mode) {
  const title = `<h3>${MODES[mode.mode]}</h3>`;
  if (!mode.started) return `<div>${title}<p class="muted" style="margin:6px 0 0">None started</p></div>`;
  return `<div>${title}<div class="vz">${bars(STEPS.map(([key, label]) => ({label, value: mode[key], text: key === 'started' ? String(mode[key]) : `${mode[key]} · ${share(mode[key], mode.started)}`,
    tip: `${MODES[mode.mode]} · ${label.toLowerCase()} ${mode[key]} of ${mode.started}`})))}</div></div>`;
}

const PARTS = [['sent', 'good', 'Sent'], ['waiting', 's1', 'Ready, waits for Submit'], ['person', 'warn', 'Needs the person'], ['failed', 'bad', 'Failed'], ['stopped', 'off', 'Stopped by the person'], ['open', 's6', 'Still open']];
const endings = modes => stacks(modes.filter(mode => mode.started).map(mode => ({label: MODES[mode.mode], text: `${mode.sent} of ${mode.started} sent`, parts: PARTS.map(([key, tone]) => ({value: mode[key], tone})),
  tip: `${MODES[mode.mode]} · ${PARTS.filter(([key]) => mode[key]).map(([key, , words]) => `${words.toLowerCase()} ${mode[key]}`).join(' · ')}`})), PARTS.filter(([key]) => total(modes, key)).map(([, tone, words]) => [tone, words]), {scale: true});

// All modes together, two of the app's words for the same thing (a CAPTCHA) as one.
function reasons(modes) {
  const list = [];
  for (const [ended, reason, n] of modes.flatMap(mode => mode.why)) entry(list, [ended, reason ? plain(reason) : ''], [0])[0] += n;
  return list.map(({key: [ended, words], counts: [n]}) => ({ended, words, n})).sort((a, b) => b.n - a.n);
}
const whyChart = (list, all) => bars(list.map(({ended, words, n}) => ({label: upper(words || ENDS[ended]), hint: words ? ENDS[ended].toLowerCase() : '', value: n, text: `${n} · ${share(n, all)}`})));

function siteChart(modes) {
  const list = [];
  for (const [site, sent, all] of modes.flatMap(mode => mode.sites)) { const counts = entry(list, [site], [0, 0]); counts[0] += sent; counts[1] += all; }
  return stacks(list.sort((a, b) => b.counts[1] - a.counts[1]).map(({key: [site], counts: [sent, all]}) => ({label: upper(plain(site || 'other')), text: `${sent} of ${all} sent`,
    parts: [{value: sent, tone: 'good'}, {value: all - sent, tone: 'off'}], tip: `${upper(plain(site || 'other'))} · sent ${sent} of ${all} · ${share(sent, all)}`})), [['good', 'Sent'], ['off', 'Not sent']], {scale: true});
}

function table(modes) {
  const cell = (n, of) => `<td style="white-space:nowrap"><b>${n}</b>${of ? ` <span class="muted">${share(n, of)}</span>` : ''}</td>`;
  return `<div class="scroll" style="overflow-x:auto"><table style="min-width:1000px"><tr><th>Mode</th><th>Started</th><th>Filled</th><th>Ready</th><th>Sent</th><th>Still open</th><th>Why the others stopped</th><th>Sent per form system</th></tr>${modes.map(({mode, started, filled, ready, sent, open, why, sites}) => `<tr><td style="white-space:nowrap">${MODES[mode]}</td><td><b>${started}</b></td>${[filled, ready, sent].map(n => cell(n, started)).join('')}<td>${open}</td>
<td class="muted">${why.map(([ended, reason, n]) => `${ENDS[ended]}${reason ? `: ${esc(plain(reason))}` : ''} ×${n}`).join('<br>') || '–'}</td>
<td class="muted">${sites.map(([site, done, all]) => `${esc(plain(site || 'other'))} ${done} of ${all}`).join('<br>') || '–'}</td></tr>`).join('')}</table></div>`;
}

function graphs(modes) {
  const started = total(modes, 'started'), sent = total(modes, 'sent'), why = reasons(modes), stops = why.reduce((sum, {n}) => sum + n, 0);
  const lead = [[`${started} started`], [`${sent} sent · ${share(sent, started)}`, sent ? 'good' : 'off'], ...(why[0] ? [[`Stops most: ${why[0].words || ENDS[why[0].ended].toLowerCase()} · ${why[0].n}`, 'warn']] : [])];
  const chart = `<div class="ap-modes">${modes.map(funnel).join('')}</div>
<div class="ap-two"><div><h3>How they ended</h3><div class="vz">${endings(modes)}</div></div><div><h3>Sent per form system</h3><div class="vz">${siteChart(modes)}</div></div></div>
${why.length ? `<div class="ap-two"><div style="grid-column:1 / -1"><h3>Why the others stopped</h3><div class="vz">${whyChart(why, stops)}</div></div></div>` : ''}`;
  return figure({lead, chart, table: table(modes)});
}

/** The card. `data`: funnelAnswers' answer (shared/application-funnel.js); without a PostHog key or any answer it says so. `top`: admin/reliability-card.js's graph. */
export function applicationsCard(data, top = '') {
  const modes = data?.rows ? funnelOf(data.rows.rows || []) : [];
  const empty = data?.noKey ? 'PostHog is not connected.' : data?.rows ? 'No applications reported yet: they come with the first app version that sends them.' : 'PostHog did not answer yet.';
  const heading = top ? `${top}<h3 style="margin:26px 0 2px;font-size:13.5px">From started to sent</h3>` : '<h2>📮 Applications: from started to sent</h2>';
  return `<section class="card" id="applications" style="margin-bottom:12px">${heading}<small class="muted">the last 30 days. Ready = nothing left but Submit${data?.problem ? ` · ⚠️ ${esc(data.problem)}, these are the last numbers` : ''}</small>
${modes.some(mode => mode.started) ? graphs(modes) : `<p class="muted">${empty}</p>`}</section>`;
}
