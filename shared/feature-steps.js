// What the steps of the app's features say (event feature_step; the question is shared/app-usage.js `steps`): their names, what the counts point to, and the one to name in the Monday message.
// Used by the card "Features never used" (admin/feature-steps.js) and shared/app-usage-weekly.js. The app's side: desktop/lib/feature-rules.js, public repo. Guard: test/unit/admin/feature-steps.test.js.

/** The app's fixed feature names -> what the owner reads. A name that is not here yet shows as it is. */
export const FEATURES = {tailor: 'Tailor CV + cover letter', match: 'Check CV against the job', apply: 'Apply (one job)', batch: 'Apply to several jobs', import: 'Import a job', questions: 'Questions',
  record: 'Record an interview', review: 'Review of a recording', prep: 'Interview preparation', calendar: 'Calendar', gmail: 'Connect Gmail', linkedin: 'LinkedIn jobs',
  extension: 'Chrome extension', telegram: 'Telegram', strategy: 'Change the strategy', reports: 'Reports'};

/** What one feature's counts point to. People who are not ready say nothing about it; one person is no pattern. */
export function says(unseen, unused, used) {
  const ready = unseen + unused + used;
  if (!ready) return 'nobody needed it yet';
  if (ready < 2) return 'one person only';
  if (used * 2 >= ready) return 'used';
  return unseen >= unused ? 'hard to find' : 'seen, not used: ask why';
}

/** rows as the card gets them -> the feature that the fewest use of those who could ({name, unseen, unused, used, hidden: more never saw it than left it}), or null when nothing stands out. */
export function leastUsed(rows = []) {
  const open = rows.filter(([name, , unseen, unused, used]) => Object.hasOwn(FEATURES, name) && ['hard to find', 'seen, not used: ask why'].includes(says(unseen, unused, used)))
    .map(([name, , unseen, unused, used]) => ({name: FEATURES[name], unseen, unused, used, hidden: unseen >= unused}));
  const ready = one => one.unseen + one.unused + one.used;
  return open.sort((a, b) => a.used / ready(a) - b.used / ready(b) || ready(b) - ready(a))[0] || null;
}
