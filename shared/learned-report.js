// The two count reports of the /privacy paragraph the owner approved (23 Dec 2026): one per application form ('application') and one of what the profile holds ('learning'),
// cut to the listed numbers and fixed words before anything reads them. Anything else is dropped; a new field needs the owner's yes and the paragraph. Guard: test/unit/shared/learned.test.js.
const ENVELOPE = ['kind', 'at', 'install', 'version', 'platform'];
export const MODES = ['standard', 'background', 'full-automation'];   // the app sends Apply for me as Full automation: the paragraph names three
/** What went wrong on our side (desktop/lib/reliability-records.js FLAGS, without the site's own real checks). */
export const PROBLEMS = ['falseCheck', 'clearedCheck', 'checkBack', 'refused', 'notTaken', 'held', 'corrected', 'clicksDropped'];
export const HELD = ['our_mark', 'old_date'];   // why an answer was held (desktop/lib/answer-chain.js)
export const FROM = ['details', 'kit', 'ai', 'setting'];
export const ABOUT = ['profile', 'needed', 'not_known', 'proposed', 'click_failed', 'again', 'had'];
export const LEARNED = ['gained', 'widened', 'matched', 'merged', 'added'];
export const RECORDS = ['confirmed', 'fresh', 'guess', 'contradiction'];
const JOB = /^[0-9a-f]{16,40}$/;   // a random number the app keeps for the job: never its address or a hash of it

const whole = value => Number.isInteger(value) && value >= 0 && value <= 500;
/** The listed numbers of a group; undefined when it holds none: unknown is never 0. */
function counts(group, keys) {
  const out = Object.fromEntries(keys.filter(key => whole(group?.[key])).map(key => [key, group[key]]));
  return Object.keys(out).length ? out : undefined;
}
const envelope = item => Object.fromEntries(ENVELOPE.filter(key => typeof item[key] === 'string').map(key => [key, item[key].slice(0, 64)]));
const given = out => Object.fromEntries(Object.entries(out).filter(([, value]) => value !== undefined));

/** One application form's report as it may be stored: the envelope and the listed counts and words. null without a random job number. */
export function cleanApplication(item) {
  if (!JOB.test(String(item.job || ''))) return null;
  const problems = Array.isArray(item.problems) ? PROBLEMS.filter(word => item.problems.includes(word)) : undefined;
  return given({...envelope(item), job: item.job, mode: MODES.includes(item.mode) ? item.mode : undefined, step: typeof item.step === 'boolean' ? item.step : undefined,
    problems, filled: whole(item.filled) ? item.filled : undefined, corrected: whole(item.corrected) ? item.corrected : undefined,
    held: counts(item.held, HELD), from: counts(item.from, FROM), about: counts(item.about, ABOUT), learned: counts(item.learned, LEARNED)});
}

/** The daily snapshot as it may be stored: how many records of each kind and how many open questions. null when neither is a number. */
export function cleanLearning(item) {
  const held = counts(item.held, RECORDS), open = whole(item.open) ? item.open : undefined;
  return held || open !== undefined ? given({...envelope(item), held, open}) : null;
}
