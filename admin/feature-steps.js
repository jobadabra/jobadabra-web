// The card "Features never used" on /admin/growth/app-usage: how far each person got with each feature, and what that points to (hard to find, not wanted, or nobody is ready for it yet).
// Why (13 Dec 2026, owner: "observe/track features never used... either they're hard to find, either they're useless, either the users never reached in a state to be prepared"): a count of use alone
// cannot tell these three apart. The app reports the steps (event feature_step); the question is shared/app-usage.js `steps`. Guard: test/unit/admin/feature-steps.test.js.
import {FEATURES, says} from '../shared/feature-steps.js';
import {esc} from '../shared/html.js';

/** rows: [feature, not ready, never saw it, saw it and never used it, used it]; the least used of those who could use it first. */
export function featureSteps(rows = []) {
  if (!rows.length) return '';
  // One person says little and nobody says nothing, so these two come after the rest.
  const share = ([, , unseen, unused, used]) => { const ready = unseen + unused + used; return ready > 1 ? used / ready : 3 - ready; };
  const line = ([name, notReady, unseen, unused, used]) => `<tr><td style="text-align:left">${esc(Object.hasOwn(FEATURES, name) ? FEATURES[name] : name)}</td>${[notReady, unseen, unused, used].map(n => `<td${n ? '' : ' class="muted"'}>${Number(n)}</td>`).join('')}<td style="text-align:left">${says(unseen, unused, used)}</td></tr>`;
  return `<div style="overflow-x:auto"><table class="back"><tr><th style="text-align:left">Feature</th><th>Not ready yet</th><th>Never saw it</th><th>Saw it, not used</th><th>Used it</th><th style="text-align:left">Points to</th></tr>${[...rows].sort((a, b) => share(a) - share(b)).map(line).join('')}</table></div>`;
}
