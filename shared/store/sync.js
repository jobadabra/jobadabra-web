// How a computer's or phone's changes enter the account's store (spec "Sync with an offline Mac"). Pull is AccountStore.changes(since). Nothing calls this yet.
// The Profile and search settings are kept as written (owner, 31 Dec 2026). Answers to private form questions stay on the computer: the texts/sensitive record is never kept.
// Two records are replaced whole, never merged and with no losing side kept: settings/prepare_inputs (its parts must never be mixed) and a job's posting text (the latest one stands).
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
export const POSTING_MAX = 20000;
const isPosting = (table, data) => table === 'sections' && String(data?.name).startsWith('posting:');
function barred(op) {
  if (op.table === 'files') return 'file route';   // a file's record and its sealed object change together (shared/store/account-files.js)
  if (op.delete) return null;
  if (op.table === 'lists' && !listItem(op.id, op.set)) return 'not for the phone';
  // A job's posting text (jobadabra lib/store-postings.js) is of a bounded size.
  if (op.table === 'sections' && String(op.set.name).startsWith('posting:') && String(op.set.text ?? '').length > POSTING_MAX) return 'not kept';
  return op.table === 'texts' && op.id === 'sensitive' ? 'not kept' : null;
}

async function keepLost(store, op, writer, id, lost) {
  if (Object.keys(lost).length) await store.put('conflicts', {id: op.opId, data: {table: op.table, id, lost, at: store.now().toISOString()}}, {writer, ...(writer === 'server' ? {base: 0} : {})});   // the server names a base; the id is the op's, so a replay adds none
}

async function remove(store, op, writer, held) {
  if (!held) return {status: 'ok'};
  if (held.rev !== op.base) return {status: 'refused', why: 'newer'};   // postings too: a removal sent late never takes away another computer's newer one
  if (await sent(store, op.table, held.id)) return {status: 'refused', why: 'sent'};
  const done = await store.remove(op.table, held.id, {writer, base: held.rev});
  return done.ok ? {status: 'ok', rev: done.rev} : null;   // null: it moved while we looked; read it again
}

async function change(store, op, writer, id, held) {
  if (!held && op.base > 0) {
    if (op.table !== 'lists') await keepLost(store, op, writer, id, op.set);   // worked out again by the computer, never something to read back
    return {status: 'gone'};
  }
  const whole = op.table === 'lists' || (op.table === 'settings' && op.id === 'prepare_inputs') || isPosting(op.table, op.set);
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
  await keepLost(store, op, writer, done.id, lost);
  return {status: 'ok', id: done.id, rev: done.rev, ...(kept.length ? {kept} : {}), ...(theirs ? {theirs} : {})};
}

// A result is kept with the time (`at`), so a repeat of the same op says the age as it is by then.
const aged = (store, theirs) => Object.fromEntries(Object.entries(theirs).map(([field, {at, ...rest}]) => [field, {...rest, age: at ? Math.max(0, Math.round((store.now().getTime() - Date.parse(at)) / 1000)) : null}]));

async function one(store, op, writer, room) {
  const seen = await store.opResult(op.opId);
  if (seen) return seen;
  const {id} = await store.place(op.table, {id: op.id, urlKey: op.urlKey, data: op.set ?? {}});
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
export async function push(store, ops, {writer, full = false, run = false, room} = {}) {   // run: our own server's search (run.js), the only other one to push
  if (!PUSHERS.includes(writer) && !(run && writer === 'server')) throw new Error('who is pushing?');
  const results = [];
  for (const op of ops) {
    let result;
    try {
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(op?.opId ?? '') || op.table === 'conflicts' || !Number.isInteger(op.base) || (!op.delete && (!op.set || typeof op.set !== 'object'))) throw new BadRecord('bad op');
      const why = barred(op) ?? (full && !op.delete && !(await store.opResult(op.opId)) ? 'full' : null);
      // Not kept under the opId: a later version of the site may take it.
      result = why ? {status: 'refused', why} : await one(store, op, writer, room);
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
