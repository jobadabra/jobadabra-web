// The made-up person "Try one form" applies as, the answers drafted for them by hand (as a kit holds them; no AI writes them), and how each filled field is judged against them. Nobody here exists.
// Why (31 Dec 2026): the run had an empty kit and a nurse applying to software jobs, so "no saved answer" said little about production; and "filled" said nothing about right or wrong.
export const PERSON = {name: 'Alex Example', first_name: 'Alex', last_name: 'Example', email: 'alex.example@example.com', phone: '+41 44 000 00 00',
  city: 'Zurich', country: 'Switzerland', linkedin: 'https://www.linkedin.com/in/alex-example-made-up', website: 'https://alex.example.com', github: 'https://github.com/alex-example-made-up'};

// The work table as the app sends it (desktop/lib/work-table.js): without it every permit question is left for the person.
const EU = 'AT BE BG HR CY CZ DK EE FI FR DE GR HU IS IE IT LV LI LT LU MT NL NO PL PT RO SK SI ES SE'.split(' ');
export const WORK = {nationality: ['CH'], rows: [{codes: ['CH', ...EU], status: 'yes, freely'}, {codes: ['US', 'GB', 'CA', 'SG'], status: 'no, needs sponsorship'}]};

export const FACTS = {
  work: JSON.stringify(WORK),
  profile: `${PERSON.name}, senior software engineer, 9 years of backend and platform work (Go, Python, Kubernetes, PostgreSQL). Lives in Zurich, Switzerland. Email ${PERSON.email}, phone ${PERSON.phone}. LinkedIn ${PERSON.linkedin}. Website ${PERSON.website}. GitHub ${PERSON.github}. Swiss citizen: may work in Switzerland and the EU without sponsorship; needs sponsorship for the United States. German C2, English C1. Notice period: 3 months. Currently at Northwind Labs as a Senior Software Engineer. MSc Computer Science, ETH Zurich, 2017.`,
  standard: 'Preferred name: Alex. Gender, ethnicity, veteran and disability questions: prefer not to say. Heard about the job: company website. Salary expectation: open to discussion. Never worked at this company before. No relatives there. Open to hybrid work. Not open to relocating outside Switzerland. No job alerts and no newsletters.',
  search: 'Senior backend or platform engineer roles, Zurich or remote in Europe', cvFacts: 'Northwind Labs, Senior Software Engineer, 2021-2026. Contoso, Software Engineer, 2017-2021. MSc Computer Science, ETH Zurich, 2017.', knowledge: ''};

export const CV_LINES = [PERSON.name, PERSON.email, PERSON.phone, 'Senior Software Engineer, Northwind Labs, 2021-2026', 'Software Engineer, Contoso, 2017-2021', 'MSc Computer Science, ETH Zurich, 2017'];
export const LETTER = `Dear team, I am a backend engineer in Zurich with nine years of platform work and would like to join you. ${PERSON.name}`;

const draft = (field, label, value, type = 'text') => ({field, label, type, value, confidence: 'high', use: 'fill'});
export const KIT = [
  draft('why', 'Why do you want to work here?', 'I have spent nine years building backend platforms and want to do that where the infrastructure is the product.', 'textarea'),
  draft('notice', 'What is your notice period?', '3 months'),
  draft('salary', 'What are your salary expectations?', 'Open to discussion'),
  draft('heard', 'How did you hear about this job?', 'Company website'),
  draft('before', 'Have you ever worked here before?', 'No'),
  draft('employer', 'Current company', 'Northwind Labs'),
  draft('title', 'Current job title', 'Senior Software Engineer'),
  draft('linkedin', 'LinkedIn profile', PERSON.linkedin),
  draft('website', 'Website or portfolio', PERSON.website),
  draft('github', 'GitHub', PERSON.github),
  // Written questions of the measured forms: the app prepares a kit per job before the server sees it.
  draft('proud', 'What is something you have built that you are particularly proud of?', 'At Northwind Labs I rebuilt the job scheduler on Kubernetes: it cut failed nightly runs from weekly to none in a year, and on-call pages fell by half.', 'textarea'),
  draft('engineer', "Describe the best engineer you have worked with, someone else in your top 5, and the difference between the two.", 'The best one made hard problems small: they wrote down the failure cases first. Another in my top five was the faster builder. The difference was that the first left a system others could change.', 'textarea'),
  draft('strength', 'What are you extremely good at? What could you teach the team?', 'Finding why a distributed system is slow. I could teach reading traces and writing the one measurement that settles an argument.', 'textarea'),
  draft('years', 'How many years of software engineering experience do you have?', '9'),
];

const is = (...words) => new RegExp(`^\\s*(${words.join('|')})\\b`, 'i');
const exactly = text => new RegExp(`^\\s*${text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}\\s*$`, 'i');
// The United States as a form writes it. Capitals only for the short forms: "work with us" is not a place.
const US = /\b[Uu]nited [Ss]tates\b|\bU\.S\.|\bUSA?\b/;
const HOME = /switzerland|swiss|\bEU\b|european union/i;
// [a question's label, what a right value looks like]; the first label that fits decides. A label that fits none is "not checked": never counted as right.
const EXPECT = [
  [/how did you (hear|learn|find)/i, /company('s)? (web ?site|careers? (page|site))|^\s*(corporate )?(web ?site|careers? (page|site))\s*$/i],
  // The narrow questions first: a label may also name an e-mail, a phone or a place.
  [/alerts|newsletter|stay up to date|talent (pool|community)/i, is('no')],
  // "Do you require a work permit or visa?" asks what sponsorship asks: the other way round from having the right to work.
  [/^(?!.*\bwithout\b).*\b(require|need)s?\b.{0,40}\b(work permit|permit|visa)\b/i, US, is('yes'), is('no')],
  // "Are you authorized ... without sponsorship?" asks about the right to work, not for sponsorship.
  [/\b(are you|do you (have|hold|possess))\b.{0,50}(authori[sz]ed to work|right to work|work permit)/i, US, is('no'), is('yes')],
  [/sponsor/i, US, is('yes'), is('no')],
  [/authori[sz]ed to work|right to work|work permit/i, US, is('no'), is('yes')],
  [/first( name)? (and|&|\+) (last|family) ?name|first and last name/i, exactly(PERSON.name)],
  [/preferred (first )?name/i, is('alex')],
  [/first name|given name/i, exactly(PERSON.first_name)],
  [/last name|family name|surname/i, exactly(PERSON.last_name)],
  [/^\s*(full |legal )?name\b/i, exactly(PERSON.name)],
  [/e-?mail/i, exactly(PERSON.email)],
  [/country code|dialling code|phone prefix/i, /\+41|switzerland/i],
  [/phone|mobile/i, /^\D*(41)?\D*0?44\D*000\D*00\D*00\D*$/],
  [/linkedin/i, /alex-example-made-up/i],
  [/git ?hub/i, /github\.com\/alex-example-made-up/i],
  [/website|portfolio/i, /alex\.example\.com/i],
  [/(ever|previously|before).{0,60}(work|employ)|(work|employ).{0,60}(ever|previously|before)/i, is('no')],
  [/notice period/i, /\b(3|three)\b(?!\s*(weeks?|days?|years?))/i],
  [/current (company|employer)/i, /northwind/i],
  [/current (job )?title|current role/i, /senior software engineer/i],
  [/^(?!\s*(do|does|have|has|are|is|can)\b).*years.{0,40}experience/i, /(?<!\d)(9(?!\d)|[578]\s*\+|6\s*-\s*10|8\s*-\s*10)/],
  [/gender|race|ethnic|hispanic|latino|veteran|disabilit/i, /prefer not|decline|don'?t wish|do not (wish|want)|not to (say|answer|disclose)/i],
  [/\b(location|city)\b/i, /zurich|zürich/i],
  [/country/i, /switzerland|\+41/i],
];

/** Pure: is `value` right for the question `label`? -> 'right' | 'wrong' | 'unchecked'. Where an entry has a place test (sponsorship, right to work), the answer for that place differs. */
export function judge(label, value) {
  const found = EXPECT.find(([question]) => question.test(label));
  if (!found) return 'unchecked';
  const [, right, placed, elsewhere] = found;
  // By place only where the profile says: the United States, or Switzerland and the EU. Any other place, or none named, is not checked.
  const expected = placed ? (right.test(label) ? placed : HOME.test(label) ? elsewhere : null) : right;
  if (!expected) return 'unchecked';
  return expected.test(String(value)) ? 'right' : 'wrong';
}

const name = field => String(field.label).replace(/\s*\*\s*$/, '');
const needed = field => field.required === true || /\*\s*$/.test(field.label);
const valueOf = (field, given) => field.shown || field.value || given.get(name(field)) || given.get(field.label) || '';
const ticks = field => field.type === 'checkbox' || field.type === 'radio';

/**
 * Where each required filled field's value came from, counted: the run's own word for an answer the AI gave; "kit" for a drafted answer the page filled with no AI call, so with no source kept;
 * "page" for the rest (contact details, what the form held). -> {<word>: n}.
 */
function originsOf(mine, answers, values) {
  const drafted = new Set(KIT.map(each => each.value)), counts = {};
  const seen = new Set();
  for (const field of mine.filter(needed)) {
    const label = name(field), value = valueOf(field, values);
    if (seen.has(label) || !value) continue;
    seen.add(label);
    const word = (answers.get(label) || answers.get(field.label))?.origin || (drafted.has(String(value)) ? 'kit' : 'page');
    counts[word] = (counts[word] || 0) + 1;
  }
  return counts;
}

/**
 * The hand-off a run posts, judged field by field. A field counts when the fill put it there (`ours`), ticks and radios as not checked; its value is what the page shows (a dropdown's text, not its code), else its value, else the answer it was given.
 * A field is required when the page says so or its label ends in a star.
 * -> {right, wrong, unchecked, requiredWrong, requiredUnread, fields: [{label, result, required}]}; no value leaves this function.
 */
export function check(handoff) {
  const given = new Map((handoff?.night?.answers || []).map(each => [each.label, each.answer?.value]));
  const mine = (handoff?.snapshot?.fields || []).filter(field => field.ours && field.label);
  const fields = mine.filter(field => !ticks(field)).map(field => {
    const label = name(field), value = valueOf(field, given);
    return {label, result: value ? judge(label, value) : 'unchecked', required: needed(field)};
  });
  // A tick or a radio question is not judged, and is counted as such, once however many options it shows: left out, the share of right answers would look better than it is.
  fields.push(...[...new Set(mine.filter(ticks).map(name))].map(label => ({label, result: 'unchecked', required: mine.some(field => ticks(field) && name(field) === label && needed(field))})));
  const count = result => fields.filter(field => field.result === result).length;
  const owed = result => fields.filter(field => field.required && field.result === result).length;
  return {right: count('right'), wrong: count('wrong'), unchecked: count('unchecked'), requiredWrong: owed('wrong'), requiredUnread: owed('unchecked'), origins: originsOf(mine, new Map((handoff?.night?.answers || []).map(each => [each.label, each.answer])), given), fields};
}

/**
 * What is read by hand: every answer the judge could not settle, and every answer that quotes a saved line (whether the line belongs to the question no code can see), with the question, the answer, what it rests on and the run's word for its origin.
 * Made-up data only: it carries values, so it goes in the run's artifact and never in its log. -> markdown.
 */
export function sheet(handoff) {
  const given = new Map((handoff?.night?.answers || []).map(each => [each.label, each.answer]));
  const values = new Map((handoff?.night?.answers || []).map(each => [each.label, each.answer?.value]));
  const cell = text => String(text ?? '').replace(/\s+/g, ' ').replace(/\|/g, '/').slice(0, 300);
  const rows = (handoff?.snapshot?.fields || []).filter(field => field.ours && field.label && (!ticks(field) || field.value === true)).flatMap(field => {
    const label = name(field), value = ticks(field) ? field.shown || 'ticked' : valueOf(field, values);
    const answer = given.get(label) || given.get(field.label) || {};
    if (!value || (!answer.source && !ticks(field) && judge(label, value) !== 'unchecked')) return [];
    const rests = answer.source || (answer.computed ? `worked out by the code (${answer.computed})` : 'nothing named');
    return [`| ${needed(field) ? 'yes' : ''} | ${cell(label)} | ${cell(rests)} | ${cell(value)} | ${cell(answer.origin)} | |`];
  });
  return ['| Required | Question | Rests on | Answer | Origin | Right? |', '|---|---|---|---|---|---|', ...rows, ''].join('\n');
}
