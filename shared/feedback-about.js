// Where a feedback was sent from: a fixed code of the place (`about`), the attempt it was pressed on (`attempt`, the id of that attempt's automatic reports) and the reasons the person picked (`chips`).
// Why (21 Dec 2026, owner: "very easy ways (buttons, popups) for users to to report bugs"): the report then joins the steps before it. Older apps send none of the three. Guard: test/unit/shared/feedback/feedback-about.test.js.
import {ID} from './flow-report.js';
import {ATTEMPT, CHECKS} from './problem-report.js';

/** The places with a button of their own; besides these, a check's id or the name of an app page. */
export const PLACES = {connect: 'a connection that did not connect', search: 'a search', 'search-few': 'a search with few jobs', 'search-failed': 'a search that failed', application: 'an application', 'application-end': 'how an application ended', update: 'an app update', form: 'a form in Chrome'};
export const CHIPS = {'board-has-more': 'A job board I use shows more', 'company-hiring': 'A company I know is hiring', 'wrong-places': 'Wrong places', 'wrong-roles': 'Wrong roles',
  'too-few': 'Too few jobs', 'not-fit': "These jobs don't fit me", 'missing-job': 'A job I know is missing',
  stuck: 'It is stuck', 'wrong-answer': 'Wrong answer filled', 'what-next': "I don't know what to do next", 'not-sent': 'It says sent, but it was not'};
const MAX_CHIPS = 4;

/** The three fields as they are stored ('' for what is missing or of another shape; chips as a comma list). */
export function cleanAbout({about, attempt, chips} = {}) {
  const picked = Array.isArray(chips) ? [...new Set(chips)].filter(chip => typeof chip === 'string' && Object.hasOwn(CHIPS, chip)) : [];
  return {about: typeof about === 'string' && ID.test(about) ? about : '', attempt: typeof attempt === 'string' && ATTEMPT.test(attempt) ? attempt : '', chips: picked.slice(0, MAX_CHIPS).join(',')};
}

/** What a feedback says when the person only picked reasons at a place and wrote nothing: those reasons; '' without a place. */
export const pickedWords = ({about, chips}) => (about && chips ? chips.split(',').map(chip => CHIPS[chip]).join(' · ') : '');

/** The labels the inbox draws on the row, [] for a feedback without them. */
export function aboutLabels({about, attempt, chips}) {
  const place = Object.hasOwn(PLACES, about) ? PLACES[about] : Object.hasOwn(CHECKS, about) ? CHECKS[about] : about && `the page ${about}`;
  return [place && `📍 About ${Object.hasOwn(CHECKS, about) ? `"${place}"` : place}`, ...String(chips || '').split(',').filter(chip => Object.hasOwn(CHIPS, chip)).map(chip => `“${CHIPS[chip]}”`), attempt && `attempt ${attempt}`].filter(Boolean);
}
