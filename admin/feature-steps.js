// The card "Features never used" on /admin/growth/app-usage: how far each person got with each feature, and what that points to (hard to find, not wanted, or nobody is ready for it yet).
// Why (13 Dec 2026, owner: "observe/track features never used... either they're hard to find, either they're useless, either the users never reached in a state to be prepared"): a count of use alone
// cannot tell these three apart. The app reports the steps (event feature_step); the question is shared/app-usage.js `steps`. Guard: test/unit/admin/feature-steps.test.js.
import {esc} from '../shared/html.js';

/** The app's fixed feature names -> what the owner reads. A name that is not here yet shows as it is. */
export const FEATURES = {kit: 'Application kit', tailor: 'Tailor CV', letter: 'Cover letter', apply: 'Apply (one job)', batch: 'Apply to several jobs', import: 'Import a job', questions: 'Questions',
  record: 'Record an interview', review: 'Review of a recording', prep: 'Interview preparation', calendar: 'Calendar', gmail: 'Connect Gmail', gcal: 'Connect Google Calendar', linkedin: 'LinkedIn jobs',
  extension: 'Chrome extension', telegram: 'Telegram', strategy: 'Change the strategy', reports: 'Reports'};

/** What one feature's counts point to. People who are not ready say nothing about it; one person is no pattern. */
export function says(unseen, unused, used) {
  const ready = unseen + unused + used;
  if (!ready) return 'nobody needed it yet';
  if (ready < 2) return 'one person only';
  if (used * 2 >= ready) return 'used';
  return unseen >= unused ? 'hard to find' : 'seen, not used: ask why';
}

/** rows: [feature, not ready, never saw it, saw it and never used it, used it]; the least used of those who could use it first. */
export function featureSteps(rows = []) {
  if (!rows.length) return '';
  // One person says little and nobody says nothing, so these two come after the rest.
  const share = ([, , unseen, unused, used]) => { const ready = unseen + unused + used; return ready > 1 ? used / ready : 3 - ready; };
  const line = ([name, notReady, unseen, unused, used]) => `<tr><td style="text-align:left">${esc(Object.hasOwn(FEATURES, name) ? FEATURES[name] : name)}</td>${[notReady, unseen, unused, used].map(n => `<td${n ? '' : ' class="muted"'}>${Number(n)}</td>`).join('')}<td style="text-align:left">${says(unseen, unused, used)}</td></tr>`;
  return `<div style="overflow-x:auto"><table class="back"><tr><th style="text-align:left">Feature</th><th>Not ready yet</th><th>Never saw it</th><th>Saw it, not used</th><th>Used it</th><th style="text-align:left">Points to</th></tr>${[...rows].sort((a, b) => share(a) - share(b)).map(line).join('')}</table></div>`;
}
