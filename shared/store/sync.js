// How a computer's or phone's changes enter the account's store (spec "Sync with an offline Mac"). Pull is AccountStore.changes(since). Nothing calls this yet.
// The Profile and search settings are kept as written (owner, 31 Dec 2026). Answers to private form questions stay on the computer: the texts/sensitive record is never kept.
// One record is replaced whole, not merged: settings/prepare_inputs, which one computer derives from the facts, so its parts must never be mixed.
// Design: an op names the fields it changed (`set`) and their old values (`was`); a field is merged when the server still holds `was`, so no per-field history is kept.
// Which change is newer is the computer's call, without comparing clocks: an op may say how many seconds ago the person set the stage or status (`age: {field: seconds}`),
// and a kept one is answered with `theirs: {field: {value, age: seconds | null, locked?}}`. null: no person's time is known. locked: it would undo a Send.
// Invariants: the server's value wins a true conflict and the losing one is kept in `conflicts`; a delete against a newer edit is refused; a deleted record is not brought back;
// while a job has a send claim that may mean it went (not "nothing pressed", not the person's "not sent"), no push deletes it, moves it back to a stage before Send or clears applied_on, and any claim but "nothing pressed" holds its link; a repeated opId does nothing.
// Guard: test/unit/shared/store/sync.test.js.
import {BadRecord} from './account-store.js';
import {listItem} from './phone-lists.js';
import {PERSON_FIELD} from './schema.js';

const PUSHERS = ['mac', 'phone'];
const AGE_MAX = 10 * 365 * 24 * 3600;
// The app's stages before (or instead of) a Send; every other stage means it happened.
const BEFORE_SEND = ['', 'Saved', 'Kit ready', 'Applying', 'Recruiter lead', 'Dismissed'];
const sorted = value => (value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.keys(value).sort().map(k => [k, sorted(value[k])])) : Array.isArray(value) ? value.map(sorted) : value);
const same = (a, b) => JSON.stringify(sorted(a ?? '')) === JSON.stringify(sorted(b ?? ''));
// Locked while a claim may mean it went. 'not_sent' is the person's word (or their own press that pressed nothing): the job is theirs to delete or move back. Not its link (`any`): the claim is found by it, and only their own Send may follow.
const sent = async (store, table, id, {any = false} = {}) => table === 'applications' && ![...(any ? [] : ['not_sent']), 'failed_before_send', null].includes(await store.sendState(id));

/** Why this op may not be kept: 'not for the phone', 'not kept' or null. A delete keeps nothing, so it always may. */
function barred(op) {
  if (op.table === 'files') return 'file route';   // a file's record and its sealed object change together (shared/store/account-files.js)
  if (op.delete) return null;
  if (op.table === 'lists' && !listItem(op.id, op.set)) return 'not for the phone';
  return op.table === 'texts' && op.id === 'sensitive' ? 'not kept' : null;
}

async function keepLost(store, op, writer, id, lost, secret = false) {
  if (Object.keys(lost).length) await store.put('conflicts', {id: op.opId, data: {table: op.table, id, lost, ...(secret ? {private: true} : {}), at: store.now().toISOString()}}, {writer, ...(writer === 'server' ? {base: 0} : {})});   // the server names a base; the id is the op's, so a replay adds none
}

async function remove(store, op, writer, held) {
  if (!held) return {status: 'ok'};
  if (held.rev !== op.base) return {status: 'refused', why: 'newer'};
  if (await sent(store, op.table, held.id)) return {status: 'refused', why: 'sent'};
  const done = await store.remove(op.table, held.id, {writer, base: held.rev});
  return done.ok ? {status: 'ok', rev: done.rev} : null;   // null: it moved while we looked; read it again
}

// A private answer, or a value kept of one. A removal carries no content, so it goes to every reader.
const secret = one => (one.table === 'answers' || one.table === 'conflicts') && !!one.data?.private;
/** One read of the changes for a reader that is never handed a private answer: a phone, and our server's search (run.js). */
export const noSecrets = got => ({...got, changes: got.changes.filter(one => !secret(one))});

/** Drops the kept values of one answer: all of them when it was private, else only those kept while it was. */
async function forget(store, id, secret) {
  for (const one of await store.list('conflicts')) if (one.data.table === 'answers' && one.data.id === id && (secret || one.data.private)) await store.remove('conflicts', one.id, {writer: 'server', base: one.rev});
}

/**
 * One op on an answer (agreed with the app's side, 2 Jan 2027). A removal wins over every change that had not seen it: it applies whatever its base, and only a change whose base is the removal brings the row back.
 * A private answer is taken only under a yes that covers it (`privateOk`), and its removal keeps nothing, not even what was kept before. -> the op's result, or null (it moved while we looked).
 */
async function answerOp(store, op, writer, id, privateOk) {
  const row = store.rows('SELECT rev, deleted, private FROM answers WHERE id = ?', id)[0];
  const held = row && !row.deleted ? await store.get('answers', id) : null;
  const given = op.set?.private;
  if (given !== undefined && typeof given !== 'boolean') throw new BadRecord('private is true or false');
  if (op.delete) {
    if (!row) {   // removed before its first version arrived: remembered, so that version does not bring it in
      const made = await store.put('answers', {id, data: {private: false}}, {writer, base: 0});
      if (!made.ok) return null;
      const done = await store.remove('answers', id, {writer, base: made.rev});
      return done.ok ? {status: 'ok', id, rev: done.rev} : null;
    }
    if (!held) {
      if (row.private === '1') await forget(store, id, true);   // a removal cut off before it forgot is finished by saying it again
      return {status: 'ok', id, rev: row.rev};
    }
    const secret = row.private === '1';
    if (!secret && held.rev !== op.base) await keepLost(store, op, writer, id, held.data);
    const done = await store.remove('answers', id, {writer, base: held.rev});
    if (!done.ok) return null;
    await forget(store, id, secret);
    return {status: 'ok', id, rev: done.rev};
  }
  if (row?.private === '1' && given === false) throw new BadRecord('a private answer stays private');   // else it would reach a phone, and its removal would keep values
  const secret = given === true || row?.private === '1';
  if (secret && !privateOk) return {status: 'refused', why: 'no consent', id};
  const back = !!row?.deleted && op.base === row.rev;
  if ((row?.deleted && !back) || (!row && op.base > 0)) {
    if (!secret) await keepLost(store, op, writer, id, op.set);
    return {status: 'gone', id};
  }
  if (!held && typeof op.set.private !== 'boolean') throw new BadRecord('an answer says whether it is private');
  // Becoming private always takes, however stale the rest of the change is: else its value could go in without the mark, to a phone too.
  const upgrade = given === true && !!held && !held.data.private;
  const result = await change(store, back ? {...op, base: 0} : upgrade ? {...op, was: {...op.was, private: false}} : op, writer, id, held);
  if (secret && result?.status === 'ok') await hide(store, id);   // on every change to a private answer, so one cut off is finished by the next
  return result;
}

/** The values kept of an answer from before it became private are private too. */
async function hide(store, id) {
  for (const one of await store.list('conflicts')) if (one.data.table === 'answers' && one.data.id === id && !one.data.private) await store.put('conflicts', {id: one.id, data: {...one.data, private: true}}, {writer: 'server', base: one.rev});
}

async function change(store, op, writer, id, held) {
  if (!held && op.base > 0) {
    if (op.table !== 'lists') await keepLost(store, op, writer, id, op.set);   // worked out again by the computer, never something to read back
    return {status: 'gone'};
  }
  const whole = op.table === 'lists' || (op.table === 'settings' && op.id === 'prepare_inputs');
  const data = whole ? {...op.set} : {...held?.data}, lost = {}, kept = [];
  if (op.table === 'lists') data.rowId = String(op.id).replace(/^\w+:/, '');
  const locked = held && await sent(store, op.table, held.id);
  const timed = PERSON_FIELD[op.table], age = timed && Object.hasOwn(op.set, timed) ? op.age?.[timed] : null;
  const theirsAt = held && timed ? store.personAt(op.table, held.id) : null;
  let theirs;
  for (const [field, value] of whole ? [] : Object.entries(op.set)) {
    if (same(data[field], value)) continue;
    const undoes = locked && ((field === 'stage' && BEFORE_SEND.includes(value) && !BEFORE_SEND.includes(data.stage ?? '')) || (field === 'applied_on' && !value && data.applied_on));
    if (undoes) kept.push(field);
    else if (held && held.rev !== op.base && !(op.was && Object.hasOwn(op.was, field) && same(data[field], op.was[field]))) { lost[field] = value; kept.push(field); }
    else data[field] = value;
    if (field === timed && kept.includes(field)) theirs = {[field]: {value: data[field] ?? '', at: theirsAt, ...(undoes ? {locked: true} : {})}};
  }
  const mine = Number.isFinite(age) && age >= 0 && age <= AGE_MAX && !kept.includes(timed) ? new Date(store.now().getTime() - age * 1000).toISOString() : undefined;
  const done = await store.put(op.table, {id: op.id, urlKey: op.urlKey, data, personAt: mine}, {writer, base: held?.rev ?? 0});
  if (!done.ok) return done.error === 'taken' ? {status: 'taken', id: done.current.id, rev: done.current.rev} : null;
  await keepLost(store, op, writer, done.id, lost, op.table === 'answers' && !!(held?.data?.private || op.set.private));
  return {status: 'ok', id: done.id, rev: done.rev, ...(kept.length ? {kept} : {}), ...(theirs ? {theirs} : {})};
}

// A result is kept with the time (`at`), so a repeat of the same op says the age as it is by then.
const aged = (store, theirs) => Object.fromEntries(Object.entries(theirs).map(([field, {at, ...rest}]) => [field, {...rest, age: at ? Math.max(0, Math.round((store.now().getTime() - Date.parse(at)) / 1000)) : null}]));

async function one(store, op, writer, room, privateOk) {
  const seen = await store.opResult(op.opId);
  if (seen) return seen;
  const {id} = await store.place(op.table, {id: op.id, urlKey: op.urlKey, data: op.set ?? {}});
  if (op.table === 'answers') {
    for (let tries = 0; tries < 3; tries++) {
      const result = await answerOp(store, op, writer, id, privateOk);
      if (!result) continue;
      if (result.status !== 'refused') await store.keepOp(op.opId, result);   // a refusal is asked again after the yes
      return result;
    }
    return {status: 'busy'};
  }
  const before = await store.get(op.table, id);
  // A job not here yet, by its id and by its link: only that counts against the cap (limits.js). Not kept under the opId, so it goes in once there is room.
  const fresh = !!room && op.table === 'matches' && !op.delete && !before && !(op.urlKey && await store.byLink('matches', op.urlKey));
  const full = fresh ? await room.full() : false;
  if (full === null) return {status: 'busy', id};   // sent again later
  if (full) return {status: 'refused', why: 'job limit', id};
  // A sent job's link cannot change under it: its claim is found by the link.
  if (!op.delete && before && await sent(store, op.table, id, {any: true}) && !(await store.linkOf(id, op.urlKey))) return {status: 'refused', why: 'sent', id};
  for (let tries = 0; tries < 3; tries++) {
    const held = tries ? await store.get(op.table, id) : before;
    const result = op.delete ? await remove(store, op, writer, held) : await change(store, op, writer, id, held);
    if (result) {
      // Not the date header: it comes every quarter of an hour, so its ids would pile up for good, and a repeat only writes it again (the next one sets the date right). Every other id is kept: the app
      // resends an unanswered change however late, and applying it twice could undo a later change or bring a deleted row back.
      if (!(op.table === 'lists' && op.id === 'lists:meta')) await store.keepOp(op.opId, result);
      if (fresh && result.status === 'ok') room.added();
      if (op.delete && before && op.table === 'matches' && result.status === 'ok') room?.removed();
      return result;
    }
  }
  return {status: 'busy'};   // not kept, so the same op can be pushed again
}

/** Applies one push, op by op in order. With `full` (limits.js) only deletes are applied; any other new op is 'refused' 'full' and can be pushed again. With `room` (limits.js jobRoom) a new job over the account's cap is 'refused' 'job limit'. -> [{opId, status: 'ok' | 'gone' | 'taken' | 'refused' | 'busy' | 'invalid', id, rev, kept, theirs, why}]. */
export async function push(store, ops, {writer, full = false, run = false, room, privateOk = false} = {}) {   // run: our own server's search (run.js), the only other one to push
  if (!PUSHERS.includes(writer) && !(run && writer === 'server')) throw new Error('who is pushing?');
  const results = [];
  for (const op of ops) {
    let result;
    try {
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(op?.opId ?? '') || op.table === 'conflicts' || (op.table === 'answers' && writer !== 'mac') || !Number.isInteger(op.base) || (!op.delete && (!op.set || typeof op.set !== 'object'))) throw new BadRecord('bad op');
      const why = barred(op) ?? (full && !op.delete && !(await store.opResult(op.opId)) ? 'full' : null);
      // Not kept under the opId: a later version of the site may take it.
      result = why ? {status: 'refused', why} : await one(store, op, writer, room, privateOk);
      // A list row is kept under a keyed id (account-store.js place()); the computer goes on calling it by its own, sealed inside the record for the phone.
      if (op.table === 'lists' && result.id) result = {...result, id: op.id};
      if (result.theirs) result = {...result, theirs: aged(store, result.theirs)};
    } catch (error) {
      result = {status: error instanceof BadRecord ? 'invalid' : 'busy'};   // 'busy' is not kept: the computer pushes it again
    }
    results.push({opId: op?.opId, ...result});
  }
  return results;
}
