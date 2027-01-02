// What one run of our server may do with one account's copy to prepare one job (answers, CV and letter), inside that account's object (off).
// Invariants: every step needs the yes to the store AND the person's own yes to preparing ('prepare': no words yet, so nobody has it), asked again in the object's turn, and a run that is open and not over;
// a run reads the facts, the CV file and its one job, and writes only the files it made under names fixed here from its job: never a record, never the CV, never over a file a computer wrote.
// A person has at most DAY_JOBS jobs and DAY_CALLS AI calls a day, a run at most RUN_CALLS. The job counts as prepared only once answers, CV and letter are all kept; what was made from the same facts,
// texts and posting (the stamp) is not made or paid for again. Nothing of the CV or the facts is logged here. A deleted store takes its runs with it. Guard: test/unit/api/store-prepare.test.js.
import {keepFile} from './account-files.js';
import {FILL_MINUTES, fillPress, fillSlot, fillStep} from './fill-run.js';
import {byCode, inputsOf, jobAt, keptBytes, kept, keyOf, mayRead, neverPrepared, sources, takenElsewhere} from './job-source.js';
import {migrate} from './schema.js';

export const RUN_MINUTES = 15;   // a run is a few AI calls; one that died is over by then and the job can be pressed again
export const DAY_JOBS = 5, RUN_CALLS = 8, DAY_CALLS = 30;
export const PDF_MAX = 5 * 1024 * 1024, RECORD_MAX = 200 * 1024;
const JOB_TABLES = ['matches', 'applications'];
const STATES = ['ready', 'waits', 'skipped'];

const json = (status, body) => Response.json(body, {status});
const no = (status, error) => json(status, {ok: false, error});

const base64 = bytes => { let text = ''; for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(text); };
const unbase64 = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));

/** asked: {action: 'start' | 'fill-start' | 'fill-answer' (with answers), run, job: {table, id} | {code}} or {action: 'state' | 'fill-state' | 'documents', job} (our own code only) | {action: 'read' | 'spend' | 'keep' | 'end', run, ...}. */
export async function prepareRun(env, storage, account, asked, versions, now = new Date()) {
  migrate(storage);
  const sql = storage.sql, {action, run} = asked, day = now.toISOString().slice(0, 10);
  if (action === 'end') { sql.exec('DELETE FROM runs WHERE run = ?', run); return json(200, {ok: true}); }
  const may = await mayRead(env, storage, account, versions);
  if (!may) return no(403, 'no consent');
  const {codec, store} = may;

  if (['start', 'state', 'fill-start', 'fill-state', 'fill-answer', 'documents'].includes(action)) {
    const named = asked.job?.code ? await byCode(env, account, store, String(asked.job.code))
      : JOB_TABLES.includes(asked.job?.table) ? await jobAt(env, account, store, `${asked.job.table}/${asked.job.id}`) : null;
    if (!named?.data) return no(404, named?.error || 'no such job');
    const row = named, job = named.ref, code = await keyOf(row.data.url), where = (state, reason = '', more = {}) => json(200, {ok: true, state, reason, ...more});
    if (action === 'documents') return documents({env, account, codec, store, row, code});
    const taken = await takenElsewhere(store, row.data.url);
    if (taken) return where(taken);
    if (neverPrepared(row)) return where('skipped', neverPrepared(row));
    // Said before a run: our server would redraw a Word CV in our own layout, and the answers would be paid for first.
    if ((await inputsOf(store))?.wordCv) return where('waits', 'word-cv');
    const done = await kept(env, account, codec, store, `prepared/${code}.json`);
    // 'waits' may be passing (nothing to read yet), so it may be pressed again; 'ready' and 'skipped' stand while what they were made from is the same.
    const current = done && done.stamp === (await sources(env, account, store, row)).stamp ? done : null;
    // One press does both: a fill asked for a job not prepared yet opens a run that prepares it and goes on to fill it.
    const fill = action.startsWith('fill-'), press = action === 'start' || action === 'fill-start';
    if (fill && current?.state === 'ready') return fillPress({env, account, codec, store, sql, asked, row, job, code, now});
    if (action === 'fill-answer') return no(409, 'not filled');   // nothing current was filled, so nothing is waiting for an answer
    if (current && current.state !== 'waits') return where(current.state, current.reason);
    const running = sql.exec("SELECT kind FROM runs WHERE name = ? AND kind IN ('prepare', 'apply') AND ends > ?", code, now.toISOString()).toArray()[0];
    if (running) {
      if (!fill) return where('running');
      if (running.kind === 'prepare' && press) {
        if (!fillSlot(sql, code, day)) return no(429, 'daily limit');
        sql.exec("UPDATE runs SET kind = 'apply' WHERE name = ? AND kind = 'prepare'", code);
      }
      return where(running.kind === 'apply' || press ? 'preparing' : 'none');
    }
    if (!press) return current ? where(current.state, current.reason) : where('none');
    sql.exec('DELETE FROM prepare_days WHERE day < ?', day);
    const today = sql.exec('SELECT job FROM prepare_days WHERE day = ?', day).toArray().map(each => each.job);
    if (!today.includes(code) && today.length >= DAY_JOBS) return no(429, 'daily limit');
    if (fill && !fillSlot(sql, code, day)) return no(429, 'daily limit');
    sql.exec('INSERT OR IGNORE INTO prepare_days (day, job) VALUES (?, ?)', day, code);
    sql.exec('DELETE FROM runs WHERE name = ? OR ends <= ?', code, now.toISOString());   // an older fill of this job is stale: its runner is told the run is over
    sql.exec('INSERT INTO runs (run, job, name, kind, ends) VALUES (?, ?, ?, ?, ?)', run, job, code, fill ? 'apply' : 'prepare', new Date(now.getTime() + RUN_MINUTES * 60000).toISOString());
    return where('started', '', fill ? {run: 'apply'} : {});
  }

  const open = sql.exec('SELECT job, name, kind, stamp, calls FROM runs WHERE run = ? AND ends > ?', run, now.toISOString()).toArray()[0];
  if (!open) return no(401, 'run over');
  const job = await jobAt(env, account, store, open.job), code = open.name;
  if (!job) return no(404, 'no such job');
  // Taken on by the computer while this ran: nothing more is asked of the AI or kept.
  if (action === 'spend' || action === 'keep') { const taken = await takenElsewhere(store, job.data.url); if (taken) return no(409, taken); }
  if (open.kind === 'fill') return fillStep({env, account, codec, store, sql, asked, open, job, now});
  if (action === 'spend') {
    // Counted before the call is made, so a run that dies mid-call has still spent it.
    const spent = sql.exec('SELECT COALESCE(SUM(calls), 0) AS n FROM prepare_days WHERE day = ?', day).toArray()[0].n;
    if (open.calls >= RUN_CALLS || spent >= DAY_CALLS) return no(429, 'daily limit');
    sql.exec('UPDATE runs SET calls = calls + 1 WHERE run = ?', run);
    sql.exec('INSERT INTO prepare_days (day, job, calls) VALUES (?, ?, 1) ON CONFLICT (day, job) DO UPDATE SET calls = calls + 1', day, code);
    return json(200, {ok: true});
  }

  if (action === 'read') {
    const {inputs, profile, answers, posting, stamp} = await sources(env, account, store, job);
    const cv = await keptBytes(env, account, codec, store, 'cv.pdf');
    // The answers, if a run already wrote them from these same things: their letter and verdict go to the documents, and they are not drafted again.
    const held = await kept(env, account, codec, store, `prepared/${code}.kit.json`), drafted = held?.stamp === stamp ? held : null;
    sql.exec('UPDATE runs SET stamp = ? WHERE run = ?', stamp, run);
    return json(200, {ok: true, inputs, profile, answers, kitDone: !!drafted,
      job: {...job.data, description: posting, code, ...(drafted ? {kitLetter: drafted.cover_letter || '', eligible: drafted.eligible !== false} : {})}, cvPdf: cv ? base64(cv) : null});
  }

  if (action !== 'keep') return no(400, 'bad body');
  const {prepared, cv, letter, kit} = asked, files = [];
  if (!open.stamp) return no(409, 'read first');
  if (!kit && !STATES.includes(prepared?.state)) return no(400, 'bad body');
  if (!kit && prepared.state === 'ready' && (await kept(env, account, codec, store, `prepared/${code}.kit.json`))?.stamp !== open.stamp) return no(409, 'answers missing');
  const add = (name, bytes, max) => { if (bytes.byteLength > max) throw new Error('too large'); files.push({name, bytes}); };
  const text = value => new TextEncoder().encode(JSON.stringify(value));
  try {
    if (kit) add(`prepared/${code}.kit.json`, text({...kit, stamp: open.stamp}), RECORD_MAX);
    else {
      if (prepared.state === 'ready') {
        for (const [folder, made] of [['cv/tailored', cv], ['cover-letter/jobs', letter]]) {
          if (!made?.record || typeof made.pdf !== 'string') return no(400, 'bad body');
          add(`${folder}/${code}.json`, text(made.record), RECORD_MAX);
          add(`${folder}/${code}.pdf`, unbase64(made.pdf), PDF_MAX);
        }
      }
      // Last: it is what says the job is prepared, so it is there only when the rest is.
      add(`prepared/${code}.json`, text({state: prepared.state, reason: String(prepared.reason || '').slice(0, 40), by: 'server', inputsVersion: Number(prepared.inputsVersion) || 0, madeAt: now.toISOString(), stamp: open.stamp}), RECORD_MAX);
    }
  } catch { return no(400, 'bad body'); }
  // A file of the person's own computer under one of these names stops the keep before anything is written. One written during it can leave some files kept; the one that marks the job prepared is last.
  for (const file of files) {
    const {id: fileId} = await store.place('files', {data: {app_id: '', name: file.name}});
    const held = await store.get('files', fileId);
    if (held && held.writer !== 'server') return no(409, 'made on your computer');
  }
  for (const file of files) {
    const made = await keepFile(env, account, codec, store, {name: file.name, bytes: file.bytes}, {writer: 'server'});
    if (made.full) return no(507, 'full');
    if (made.moved !== undefined) return no(409, 'made on your computer');
  }
  if (kit) return json(200, {ok: true});   // the answers are the first half: the run goes on to the documents
  if (open.kind === 'apply' && prepared.state === 'ready') {
    sql.exec("UPDATE runs SET kind = 'fill', calls = 0, ends = ? WHERE run = ?", new Date(now.getTime() + FILL_MINUTES * 60000).toISOString(), run);
    return json(200, {ok: true, next: 'fill'});
  }
  sql.exec('DELETE FROM runs WHERE run = ?', run);
  return json(200, {ok: true});
}

// The finished CV and letter, for the person to read before anything is sent: only those made from what stands now.
async function documents({env, account, codec, store, row, code}) {
  const done = await kept(env, account, codec, store, `prepared/${code}.json`);
  if (done?.state !== 'ready' || done.stamp !== (await sources(env, account, store, row)).stamp) return json(200, {ok: true, state: 'none', reason: ''});
  const pdf = async name => { const bytes = await keptBytes(env, account, codec, store, name); return bytes ? base64(bytes) : ''; };
  const letter = await kept(env, account, codec, store, `cover-letter/jobs/${code}.json`);
  return json(200, {ok: true, state: 'ready', reason: '', letter: String(letter?.text || ''), cvPdf: await pdf(`cv/tailored/${code}.pdf`), letterPdf: await pdf(`cover-letter/jobs/${code}.pdf`)});
}
