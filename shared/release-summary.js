// A stable release told by topic: the shape the mail and the pages read, the AI's instructions, the check of its answer, and the grouping made by code when the AI has none.
// Why (owner, 22 Dec 2026, after 0.9.97 went out as 182 single lines): "hilight the most important/big updates", "Let's group them more", and, asked about approval: "Don't wait for me. Do the grouping by yourself. Automatically."
// A summary: {since, highlights: [{emoji, title, text, from}] (the AI's 1 to 3; none when made by code), topics: [{emoji, name, lines: [{text, from}], more?}]}. `from` are note ids and is never shown; `more` counts every change left without a line; `moreFixes` says all of them are fixes (the page says "And N small fixes.", else "And N more.").
import {FORBIDDEN} from './public-words.js';

/** The topics, fixed: the AI sorts into them, code draws their names. `words` are only the floor for a grouping made without the AI. */
export const TOPICS = [
  {id: 'apply', emoji: '📝', name: 'Applying', words: /appl|form|fill|submit|send|cv|cover|letter|answer|captcha|sign.?in/i},
  {id: 'find', emoji: '🔎', name: 'Finding jobs', words: /job|search|scout|employer|board|site|fit|scor|match/i},
  {id: 'track', emoji: '📬', name: 'Replies and follow-up', words: /mail|repl|interview|recruiter|remind|calendar|status|notif|telegram|follow/i},
  {id: 'setup', emoji: '🧠', name: 'Setup, profile and AI', words: /profile|setup|wizard|\bai\b|engine|setting|strateg|notion|language|connect/i},
  {id: 'app', emoji: '✨', name: 'The app: speed and looks', words: /screen|page|window|faster|speed|dark|button|list|tab|panel|card|update|install/i},
  {id: 'also', emoji: '➕', name: 'Also', words: null},
];
const MAX_HIGHLIGHTS = 3, MAX_LINES = 5, MAX_TOTAL_LINES = 25;
const LIMITS = {title: 70, text: 200, line: 160, topic: 40};

/** A note's id: its kind and lead, the same key the mail window drops repeats by, so it survives a re-read. */
export const noteId = section => `${section.kind}:${String(section.title || '').trim().replace(/[.!?]$/, '').toLowerCase()}`;

export const SUMMARY_PROMPT = `You write "What's new" for a stable release of Jobadabra, a Mac/Windows app that finds jobs, drafts applications and fills application forms (the user always clicks Submit).
You get every change since the previous stable release, numbered: "<n>. [kind] lead: text". Tell a person who uses the app what matters to them.
- highlights: the 1 to 3 biggest changes a person will notice most. Each may join several notes about one thing.
- topics: group the rest. Topic ids: ${TOPICS.map(topic => `"${topic.id}" (${topic.name})`).join(', ')}. In each, at most ${MAX_LINES} lines, the most important first, each line joining the notes that are about one thing; at most ${MAX_TOTAL_LINES} lines in all.
- small: in each topic, the numbers of the small changes and fixes you do not write a line for. They are only counted.
- Leave out entirely anything internal (tests, CI, tooling, refactors, costs, plans or prices).
Never say anything the notes do not say: no new numbers, no new features. Plain words, no marketing. Every highlight and line lists in "from" the numbers of the notes it rests on.
Answer ONLY a JSON object: {"highlights":[{"emoji":"🔎","title":"Up to 8 words","text":"One or two plain sentences.","from":[1,2]}],"topics":[{"id":"apply","lines":[{"text":"One plain sentence.","from":[3]}],"small":[4,5]}]}`;

/** The notes as the AI reads them. */
export const promptOf = sections => sections.map((section, at) => `${at + 1}. [${section.kind}] ${section.title}: ${section.text}`).join('\n');

const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const EMOJI = /^\p{Extended_Pictographic}️?$/u;
const numbersIn = text => clean(text).match(/\d+(?:[.,]\d+)?/g) || [];

// Why one part is refused, or null: its words fit, rest on real notes, and name no number those notes do not.
function refusal(part, max, sections) {
  const {words, from} = part;
  if (!words || words.length > max) return 'a text is empty or too long';
  if (FORBIDDEN.test(words)) return `not for the public: ${words}`;
  if (!Array.isArray(from) || !from.length || from.some(n => !Number.isInteger(n) || !sections[n - 1])) return `rests on no real note: ${words}`;
  const said = from.map(n => `${sections[n - 1].title} ${sections[n - 1].text}`).join(' ');
  return numbersIn(words).every(number => said.includes(number)) ? null : `a number the notes do not say: ${words}`;
}

// The changes a topic has no line for, as its count.
const left = notes => notes.length ? {more: notes.length, moreFixes: notes.every(note => note.kind === 'fixes')} : {};

// Biggest topic first (by the notes it holds); "Also" always last.
const ordered = sized => [...sized].sort((a, b) => (a.topic.name === 'Also') - (b.topic.name === 'Also') || b.size - a.size).map(one => one.topic);

/** The AI's answer (string or object) -> {summary} or {error}: nothing unchecked is stored. */
export function summaryFrom(answer, sections, since = null) {
  let data = answer;
  if (typeof answer === 'string') { try { data = JSON.parse((answer.match(/\{[\s\S]*\}/) || [answer])[0]); } catch { return {error: 'not JSON'}; } }
  if (!Array.isArray(data?.highlights) || !Array.isArray(data?.topics)) return {error: 'no highlights or topics'};
  if (!data.highlights.length || data.highlights.length > MAX_HIGHLIGHTS) return {error: 'highlights: 1 to 3'};
  const ids = list => [...new Set(list)].map(n => noteId(sections[n - 1]));
  const highlights = [], topics = [], seen = new Set();
  for (const item of data.highlights) {
    const title = clean(item?.title), text = clean(item?.text), emoji = clean(item?.emoji);
    const why = refusal({words: title, from: item?.from}, LIMITS.title, sections) || refusal({words: text, from: item?.from}, LIMITS.text, sections);
    if (why) return {error: why};
    highlights.push({emoji: EMOJI.test(emoji) ? emoji : '✨', title, text, from: ids(item.from)});
  }
  for (const item of data.topics) {
    const topic = TOPICS.find(known => known.id === item?.id);
    if (!topic || seen.has(topic.id)) return {error: `unknown or repeated topic: ${item?.id}`};
    seen.add(topic.id);
    const lines = [], written = new Set();
    if (!Array.isArray(item.lines) || item.lines.length > MAX_LINES) return {error: `lines in ${topic.id}: at most ${MAX_LINES}`};
    for (const line of item.lines) {
      const text = clean(line?.text), why = refusal({words: text, from: line?.from}, LIMITS.line, sections);
      if (why) return {error: why};
      line.from.forEach(n => written.add(n));
      lines.push({text, from: ids(line.from)});
    }
    const small = [...new Set(Array.isArray(item.small) ? item.small : [])].filter(n => Number.isInteger(n) && sections[n - 1] && !written.has(n));
    if (lines.length || small.length) topics.push({size: written.size + small.length, topic: {emoji: topic.emoji, name: topic.name, lines, ...left(small.map(n => sections[n - 1]))}});
  }
  if (topics.reduce((sum, one) => sum + one.topic.lines.length, 0) > MAX_TOTAL_LINES) return {error: `more than ${MAX_TOTAL_LINES} lines`};
  return {summary: {since, highlights, topics: ordered(topics)}};
}

// Two notes that say the same thing in nearly the same words ("The Activity screen now shows how many jobs were scored" / "Activity now shows ..."): one line, resting on both.
const FILLER = new Set('a an and are can in is it now of on screen the to you your'.split(' '));
const wordsOf = text => new Set((clean(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).filter(word => !FILLER.has(word)));
const same = (a, b) => { const shared = [...a].filter(word => b.has(word)).length; return shared / (a.size + b.size - shared) >= 0.8; };
// Or one lead says all the other does ("Shorter messages" / "Shorter, consistent messages"), two words at least.
const within = (a, b) => { const [short, long] = a.size <= b.size ? [a, b] : [b, a]; return short.size >= 2 && [...short].every(word => long.has(word)); };
function merged(notes) {
  const kept = [];
  for (const note of notes) {
    const words = wordsOf(note.text), lead = wordsOf(note.title), twin = kept.find(one => same(one.words, words) || within(one.lead, lead));
    if (twin) twin.from.push(noteId(note)); else kept.push({note, words, lead, from: [noteId(note)]});
  }
  return kept;
}

/**
 * The grouping made without the AI: the same topics, biggest first; a release of up to MAX_TOTAL_LINES changes names every one; a longer one gives new and improved things lines and counts the fixes and what has no room. No highlights: code cannot tell what is big,
 * and a wrong "top news" is what the owner complained about (22 Dec 2026).
 */
export function codeSummary(sections, since = null) {
  const topicOf = section => TOPICS.find(topic => topic.words?.test(`${section.title} ${section.text}`)) || TOPICS.at(-1);
  const rank = section => ({features: 0, improvements: 1}[section.kind] ?? 2);
  const groups = TOPICS.map(topic => ({topic, notes: sections.filter(section => topicOf(section) === topic).sort((a, b) => rank(a) - rank(b))}))
    .filter(group => group.notes.length).sort((a, b) => (a.topic.id === 'also') - (b.topic.id === 'also') || b.notes.length - a.notes.length);
  const plain = text => clean(text).replace(/\*([^*]+)\*/g, '$1');
  const short = sections.length <= MAX_TOTAL_LINES;   // Why (22 Dec 2026): folding a few fixes left a small release's mail naming nothing
  let room = MAX_TOTAL_LINES;
  const topics = groups.map(({topic, notes}) => {
    const shown = short ? merged(notes) : merged(notes.filter(note => rank(note) < 2)).slice(0, Math.min(MAX_LINES, room));
    room -= shown.length;
    const told = new Set(shown.flatMap(one => one.from));
    return {emoji: topic.emoji, name: topic.name, lines: shown.map(one => ({text: plain(one.note.text), from: one.from})), ...left(notes.filter(note => !told.has(noteId(note))))};
  }).filter(topic => topic.lines.length || topic.more);
  return {since, highlights: [], topics};
}

/** A summary that arrives at the site or comes back from the database: its shape and sizes, and that every `from` is a note of this release. */
export function summaryProblems(summary, sections) {
  const known = new Set(sections.map(noteId)), out = [];
  const part = (words, from, max) => { if (!clean(words) || clean(words).length > max || FORBIDDEN.test(words)) out.push(`text: ${words}`); if (!Array.isArray(from) || !from.length || !from.every(id => known.has(id))) out.push(`from: ${words}`); };
  if (!Array.isArray(summary?.highlights) || !summary.highlights.length || summary.highlights.length > MAX_HIGHLIGHTS || !Array.isArray(summary?.topics) || summary.topics.length > TOPICS.length) return ['shape'];
  for (const item of summary.highlights) { part(item?.title, item?.from, LIMITS.title); part(item?.text, item?.from, LIMITS.text); }
  for (const topic of summary.topics) {
    // Any short public name with one emoji: a text the owner approved names its topics itself (0.9.97, 22 Dec 2026). The AI's answer stays on TOPICS (summaryFrom).
    const name = clean(topic?.name);
    if (!name || name.length > LIMITS.topic || FORBIDDEN.test(name) || !EMOJI.test(clean(topic.emoji)) || !Array.isArray(topic.lines) || topic.lines.length > MAX_LINES) { out.push(`topic: ${topic?.name}`); continue; }
    if (topic.more !== undefined && !(Number.isInteger(topic.more) && topic.more > 0 && topic.more <= sections.length)) out.push(`more: ${topic.name}`);
    for (const line of topic.lines) part(line?.text, line?.from, LIMITS.line);
  }
  return out;
}
