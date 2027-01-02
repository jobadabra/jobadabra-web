// Filling a prepared job's real form with the computer off (off): what its run may read, ask and keep, and what the phone is told. Called by prepare-run.js, after the yes was checked, inside the account's object.
// Invariants: only a job whose prepared documents are current is filled (prepare-run.js asks for them first); nothing here sends anything to an employer; a private or unread field is kept without its value whatever the run says.
// A person has at most FILL_DAY_JOBS filled jobs and FILL_DAY_CALLS AI calls for filling a day, a run at most FILL_CALLS. Guard: test/unit/api/fill-job.test.js.
import {keepFile, removeFile} from './account-files.js';
import {kept, keptBytes, sources} from './job-source.js';

export const FILL_MINUTES = 10, FILL_DAY_JOBS = 5, FILL_CALLS = 20, FILL_DAY_CALLS = 60;
export const FRESH_MINUTES = 60;   // a filled form is shown again for this long; after it, pressing fills anew
export const PICTURE_MAX = 1.5 * 1024 * 1024, MOST_FIELDS = 150, VALUE_MAX = 4000;
const STATES = ['filled', 'already-applied', 'no-answers', 'bot-check', 'sign-in', 'no-form', 'closed', 'unreachable', 'failed'];
const FIELD_STATES = ['saved', 'guess', 'check', 'proposed', 'document', 'page', 'missing', 'empty', 'yours', 'unread'];
const NO_VALUE = ['yours', 'unread'];
// The kinds of question whose answer the phone may be told. The words are the public repo's `category` (src/ai/kit.py: knockout, legal, demographic, contact, normal; its fill adds preference and written).
// Any other, and none, is private: a declaration of fact (a criminal record, a public official) is a 'knockout' and cannot be told apart from the rest of them (owner, 2 Jan 2027).
const TOLD = ['normal', 'contact', 'preference', 'written'];
const CACHED = ['filled', 'already-applied', 'bot-check'];   // anything else may be passing, so a press tries again

const json = (status, body) => Response.json(body, {status});
const no = (status, error) => json(status, {ok: false, error});
const base64 = bytes => { let text = ''; for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(text); };

const slotsOf = (sql, day) => sql.exec('SELECT job FROM fill_days WHERE day = ?', day).toArray().map(each => each.job);
const hasSlot = (sql, code, day) => slotsOf(sql, day).includes(code) || slotsOf(sql, day).length < FILL_DAY_JOBS;

/** Takes one of the day's jobs to fill for this one; false when there is none left. A job pressed again keeps its own. */
export function fillSlot(sql, code, day) {
  sql.exec('DELETE FROM fill_days WHERE day < ?', day);
  if (!hasSlot(sql, code, day)) return false;
  sql.exec('INSERT OR IGNORE INTO fill_days (day, job) VALUES (?, ?)', day, code);
  return true;
}

// What the person typed on the phone for this job, by the form's own question: {at, answers}. Kept in the account's database beside the filled form, and read by every later fill of it.
const typedAt = (env, account, codec, store, code) => kept(env, account, codec, store, `fill/${code}.answers.json`);

// A private answer goes one way (owner, 2 Jan 2027): held sealed for the one fill its press starts, deleted when that run reads it, never part of the kept answers, the kept form or a reply.
const ONCE = code => `fill/${code}.once.json`;
const save = (env, account, codec, store, name, value) => keepFile(env, account, codec, store, {name, bytes: new TextEncoder().encode(JSON.stringify(value))}, {writer: 'server'});
async function dropOnce(env, account, store, code) {
  for (const row of await store.list('files')) if (row.data.name === ONCE(code)) await removeFile(env, account, store, row.id, {writer: 'server'});
}

// Only a question the kept form asked is answered, never an unread one nor a document's, and a private one only where the form says it takes one; an emptied answer is taken out. -> null (kept) or a refusal.
async function keepAnswers({env, account, codec, store, code, asked, current, now}) {
  const open = new Set(current.fields.filter(field => !NO_VALUE.includes(field.state) && field.state !== 'document').map(field => field.label));
  const hidden = new Set(current.fields.filter(field => field.answerable).map(field => field.label));
  if (asked.answers.some(each => !open.has(each.label) && !hidden.has(each.label))) return no(409, 'no such question');
  const answers = {...(await typedAt(env, account, codec, store, code))?.answers}, once = asked.answers.filter(each => hidden.has(each.label) && each.value);
  for (const {label, value} of asked.answers.filter(each => !hidden.has(each.label))) { if (value) answers[label] = value; else delete answers[label]; }
  for (const [name, value] of [[`fill/${code}.answers.json`, {at: now.toISOString(), answers}], ...(once.length ? [[ONCE(code), {run: asked.run, answers: once.map(({label, value}) => ({label, value}))}]] : [])]) {
    const made = await save(env, account, codec, store, name, value);
    if (made.full) return no(507, 'full');
    if (made.moved !== undefined) return no(409, 'busy');
  }
  return null;
}

/** 'fill-start' | 'fill-state' | 'fill-answer' for a prepared job prepare-run.js resolved (`row`, `job` its ref, `code` its name). -> {ok, state, reason, fields?, picture?}. */
export async function fillPress({env, account, codec, store, sql, asked, row, job, code, now}) {
  const day = now.toISOString().slice(0, 10), where = (state, reason = '', more = {}) => json(200, {ok: true, state, reason, ...more});
  const answering = asked.action === 'fill-answer';
  if (sql.exec("SELECT 1 AS x FROM runs WHERE name = ? AND kind = 'fill' AND ends > ?", code, now.toISOString()).toArray().length) return answering ? no(409, 'busy') : where('filling');
  const {stamp} = await sources(env, account, store, row);
  const held = await kept(env, account, codec, store, `fill/${code}.json`);
  const current = held?.stamp === stamp ? held : null;
  await dropOnce(env, account, store, code);   // no run is open, so none is still to read one
  if (answering) {
    if (!current) return no(409, 'not filled');
    if (!hasSlot(sql, code, day)) return no(429, 'daily limit');   // before the answers are kept: a refused press changes nothing
    const refused = await keepAnswers({env, account, codec, store, code, asked, current, now});
    if (refused) return refused;
  }
  // A form filled before the person's latest answers is filled anew.
  const fresh = current && CACHED.includes(current.state) && now - Date.parse(current.madeAt) < FRESH_MINUTES * 60000
    && (current.answersAt ?? '') === ((await typedAt(env, account, codec, store, code))?.at ?? '');
  const shown = async () => where(current.state, '', {fields: current.fields, filledAt: current.madeAt, picture: base64(await keptBytes(env, account, codec, store, `fill/${code}.jpg`) ?? new Uint8Array())});
  if (fresh || (current && asked.action === 'fill-state')) return shown();
  if (asked.action === 'fill-state') return where('none');
  if (!fillSlot(sql, code, day)) return no(429, 'daily limit');
  sql.exec('DELETE FROM runs WHERE (name = ? AND kind = ?) OR ends <= ?', code, 'fill', now.toISOString());
  sql.exec('INSERT INTO runs (run, job, name, kind, ends, stamp) VALUES (?, ?, ?, ?, ?, ?)', asked.run, job, code, 'fill', new Date(now.getTime() + FILL_MINUTES * 60000).toISOString(), stamp);
  return where('started');
}

// Only the named parts of each field are kept; a private one without its value.
const fieldOf = typed => given => {
  const claimed = FIELD_STATES.includes(given?.state) ? given.state : 'unread', text = (value, most) => String(value ?? '').slice(0, most);
  // An attached document is our own CV or letter, whatever the run calls its box.
  const said = claimed === 'document' || claimed === 'unread' || TOLD.includes(given?.category) ? claimed : 'yours';
  const label = text(given?.label, 300), value = NO_VALUE.includes(said) ? '' : text(given?.value, VALUE_MAX);
  // What the box holds is what the person typed on the phone: theirs, not a guess.
  const state = value && Object.hasOwn(typed, label) && typed[label] === value ? 'saved' : said;
  // Of a private box the phone learns only whether it holds something, and whether it may type into it (never a password or a secret number).
  const hidden = state === 'yours' && {filled: given?.filled === true || String(given?.value ?? '') !== '', answerable: given?.secret !== true && text(given?.kind, 12) !== 'file'};
  return {label, kind: text(given?.kind, 12), required: given?.required === true, state, value, why: state === claimed ? text(given?.why, 200) : '', ...hidden};
};

// The facts a fill answers from, in the night batch's shape (public repo desktop/ready-fill). No work table for a run without one.
async function batch({env, account, codec, store, open, job, run}) {
  const code = open.name, once = await kept(env, account, codec, store, ONCE(code));
  if (once) await dropOnce(env, account, store, code);   // read once, also by a run that is refused below
  const own = once?.run === run ? once.answers : undefined;   // only the fill the person's press started
  const {inputs, profile, answers, stamp} = await sources(env, account, store, job);
  if (stamp !== open.stamp) return no(409, 'changed');   // the facts or the posting moved since the press: nothing old is typed into a form
  const pdf = async name => { const bytes = await keptBytes(env, account, codec, store, name); return bytes ? base64(bytes) : ''; };
  const kit = await kept(env, account, codec, store, `prepared/${code}.kit.json`);
  const {url, title, company, location} = job.data;
  const typed = Object.entries((await typedAt(env, account, codec, store, code))?.answers ?? {}).map(([label, value]) => `- ${label}: ${value}`);
  const standard = typed.length ? `${answers}\n\n## The person's own answers to this form's questions\n${typed.join('\n')}` : answers;
  const cv = await pdf(`cv/tailored/${code}.pdf`);
  // The job's own CV and letter, or no fill: never without one of them, and never the general ones in their place.
  const letterPdf = await pdf(`cover-letter/jobs/${code}.pdf`);
  if (!cv || !letterPdf) return no(409, 'changed');
  return json(200, {ok: true, batch: {
    contact: {...inputs?.contact, acceptConsents: inputs?.acceptConsents !== false},
    facts: {profile, standard, search: inputs?.search || '', cvFacts: inputs?.cvFacts || '', knowledge: '', work: inputs?.work || ''},
    jobs: [{id: code.slice(0, 8), url, title: title || '', company: company || '', location: location || '', kit: {answers: kit?.answers || []}, letter: kit?.cover_letter || '', cv, letterPdf, ...(own && {private: own})}],
  }});
}

/** 'read' | 'spend' | 'keep' of an open fill run. */
export async function fillStep({env, account, codec, store, sql, asked, open, job, now}) {
  const day = now.toISOString().slice(0, 10), code = open.name;
  if (asked.action === 'spend') {
    const spent = sql.exec('SELECT COALESCE(SUM(calls), 0) AS n FROM fill_days WHERE day = ?', day).toArray()[0].n;
    if (open.calls >= FILL_CALLS || spent >= FILL_DAY_CALLS) return no(429, 'daily limit');
    sql.exec('UPDATE runs SET calls = calls + 1 WHERE run = ?', asked.run);
    sql.exec('INSERT INTO fill_days (day, job, calls) VALUES (?, ?, 1) ON CONFLICT (day, job) DO UPDATE SET calls = calls + 1', day, code);
    return json(200, {ok: true});
  }
  if (asked.action === 'read') return batch({env, account, codec, store, open, job, run: asked.run});
  const given = asked.fill;
  if (asked.action !== 'keep' || !STATES.includes(given?.state) || !Array.isArray(given.fields)) return no(400, 'bad body');
  let picture;
  try { picture = Uint8Array.from(atob(String(given.picture || '')), c => c.charCodeAt(0)); } catch { return no(400, 'bad body'); }
  if (picture.byteLength > PICTURE_MAX || (picture.byteLength && !(picture[0] === 0xff && picture[1] === 0xd8))) return no(400, 'bad body');
  const typed = await typedAt(env, account, codec, store, code);   // none is written while a run is open
  const record = {state: given.state, fields: given.fields.slice(0, MOST_FIELDS).map(fieldOf(typed?.answers ?? {})), stamp: open.stamp, madeAt: now.toISOString(), answersAt: typed?.at ?? ''};
  // The record last: it is what says the form was filled.
  for (const [name, bytes] of [[`fill/${code}.jpg`, picture], [`fill/${code}.json`, new TextEncoder().encode(JSON.stringify(record))]]) {
    const made = await keepFile(env, account, codec, store, {name, bytes}, {writer: 'server'});
    if (made.full) return no(507, 'full');
    if (made.moved !== undefined) return no(409, 'changed');
  }
  sql.exec('DELETE FROM runs WHERE run = ?', asked.run);
  return json(200, {ok: true});
}
