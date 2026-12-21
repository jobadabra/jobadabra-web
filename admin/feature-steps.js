// The feature adoption card on /admin/growth/app-usage: how far each person got with each feature, and what that points to (hard to find, not wanted, or nobody is ready for it yet).
// Why (13 Dec 2026, owner: "observe/track features never used... either they're hard to find, either they're useless, either the users never reached in a state to be prepared"): a count of use alone
// cannot tell these three apart. The app reports the steps (event feature_step); the question is shared/app-usage.js `steps`. Guard: test/unit/admin/feature-steps.test.js.
import {FEATURES, says} from '../shared/feature-steps.js';
import {esc} from '../shared/html.js';
import {figure, stacks} from './viz.js';

const stages = [['off', 'Not ready yet'], ['s6', 'Never saw it'], ['warn', 'Saw it, not used'], ['good', 'Used it']];
const labelOf = name => Object.hasOwn(FEATURES, name) ? FEATURES[name] : name;

/** rows: [feature, not ready, never saw it, saw it and never used it, used it]; the least used of those who could use it first. hints: [feature, shown a hint, said Not now, used it after a hint]. */
export function featureSteps(rows = [], hints = []) {
  if (!rows.length) return '';
  const hinted = new Map(hints.map(([name, ...counts]) => [name, counts]));
  // One person says little and nobody says nothing, so these two come after the rest.
  const share = ([, , unseen, unused, used]) => { const ready = unseen + unused + used; return ready > 1 ? used / ready : 3 - ready; };
  const afterHint = name => { const [shown, later, took] = hinted.get(name) || []; return shown ? `<td title="${Number(later)} said Not now">${Number(took)} of ${Number(shown)}</td>` : '<td class="muted">–</td>'; };
  const line = ([name, notReady, unseen, unused, used]) => `<tr><td style="text-align:left">${esc(labelOf(name))}</td>${[notReady, unseen, unused, used].map(n => `<td${n ? '' : ' class="muted"'}>${Number(n)}</td>`).join('')}${afterHint(name)}<td style="text-align:left">${says(unseen, unused, used)}</td></tr>`;
  const sorted = [...rows].sort((a, b) => share(a) - share(b));
  const chart = stacks(sorted.map(([name, notReady, unseen, unused, used]) => {
    const counts = [notReady, unseen, unused, used], label = labelOf(name);
    return {label, text: `${used} used`, sub: says(unseen, unused, used),
      parts: stages.map(([tone], i) => ({tone, value: counts[i]})),
      tip: `${label} · ${stages.map(([, words], i) => `${words}: ${counts[i]}`).join(' · ')}`};
  }), stages, {scale: true});
  const table = `<div class="usage-scroll" tabindex="0" role="region" aria-label="Feature adoption counts"><table class="back"><tr><th>Feature</th>${stages.map(([, words]) => `<th>${words}</th>`).join('')}<th title="People who used it after the app hinted at it, of those it hinted to. The hint may not be why.">Used after a hint</th><th style="text-align:left">Points to</th></tr>${sorted.map(line).join('')}</table></div>`;
  return figure({chart, table});
}
