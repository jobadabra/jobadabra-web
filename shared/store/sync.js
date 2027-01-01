// How a computer's or phone's changes enter the account's store (spec "Sync with an offline Mac"). Pull is AccountStore.changes(since). Nothing calls this yet.
// The Profile and search settings are kept as written (owner, 31 Dec 2026). Answers to private form questions stay on the computer: the texts/sensitive record is never kept.
// One record is replaced whole, not merged: settings/prepare_inputs, which one computer derives from the facts, so its parts must never be mixed.
// Design: an op names the fields it changed (`set`) and their old values (`was`); a field is merged when the server still holds `was`, so no per-field history is kept.
// Invariants: the server's value wins a true conflict and the losing one is kept in `conflicts`; a delete against a newer edit is refused; a deleted record is not brought back;
// while a job has a send claim that was not "nothing pressed", no push deletes it, moves it back to a stage before Send, clears applied_on or changes its link; a repeated opId does nothing.
// Guard: test/unit/shared/store/sync.test.js.
import {BadRecord} from './account-store.js';
import {listItem} from './phone-lists.js';

const PUSHERS = ['mac', 'phone'];
// The app's stages before (or instead of) a Send; every other stage means it happened.
const BEFORE_SEND = ['', 'Saved', 'Kit ready', 'Applying', 'Recruiter lead', 'Dismissed'];
const sorted = value => (value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.keys(value).sort().map(k => [k, sorted(value[k])])) : Array.isArray(value) ? value.map(sorted) : value);
const same = (a, b) => JSON.stringify(sorted(a ?? '')) === JSON.stringify(sorted(b ?? ''));
const sent = async (store, table, id) => table === 'applications' && !['failed_before_send', null].includes(await store.sendState(id));

/** Why this op may not be kept: 'not for the phone', 'not kept' or null. A delete keeps nothing, so it always may. */
function barred(op) {
  if (op.table === 'files') return 'file route';   // a file's record and its sealed object change together (shared/store/account-files.js)
  if (op.delete) return null;
  if (op.table === 'lists' && !listItem(op.id, op.set)) return 'not for the phone';
  return op.table === 'texts' && op.id === 'sensitive' ? 'not kept' : null;
}

async function keepLost(store, op, writer, id, lost) {
  if (Object.keys(lost).length) await store.put('conflicts', {id: op.opId, data: {table: op.table, id, lost, at: store.now().toISOString()}}, {writer});
}

async function remove(store, op, writer, held) {
  if (!held) return {status: 'ok'};
  if (held.rev !== op.base) return {status: 'refused', why: 'newer'};
  if (await sent(store, op.table, held.id)) return {status: 'refused', why: 'sent'};
  const done = await store.remove(op.table, held.id, {writer, base: held.rev});
  return done.ok ? {status: 'ok', rev: done.rev} : null;   // null: it moved while we looked; read it again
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
  for (const [field, value] of whole ? [] : Object.entries(op.set)) {
    if (same(data[field], value)) continue;
    const undoes = locked && ((field === 'stage' && BEFORE_SEND.includes(value) && !BEFORE_SEND.includes(data.stage ?? '')) || (field === 'applied_on' && !value && data.applied_on));
    if (undoes) kept.push(field);
    else if (held && held.rev !== op.base && !(op.was && Object.hasOwn(op.was, field) && same(data[field], op.was[field]))) { lost[field] = value; kept.push(field); }
    else data[field] = value;
  }
  const done = await store.put(op.table, {id: op.id, urlKey: op.urlKey, data}, {writer, base: held?.rev ?? 0});
  if (!done.ok) return done.error === 'taken' ? {status: 'taken', id: done.current.id, rev: done.current.rev} : null;
  await keepLost(store, op, writer, done.id, lost);
  return {status: 'ok', id: done.id, rev: done.rev, ...(kept.length ? {kept} : {})};
}

async function one(store, op, writer) {
  const seen = await store.opResult(op.opId);
  if (seen) return seen;
  const {id} = await store.place(op.table, {id: op.id, urlKey: op.urlKey, data: op.set ?? {}});
  const before = await store.get(op.table, id);
  // A sent job's link cannot change under it: its claim is found by the link.
  if (!op.delete && before && await sent(store, op.table, id) && !(await store.linkOf(id, op.urlKey))) return {status: 'refused', why: 'sent', id};
  for (let tries = 0; tries < 3; tries++) {
    const held = tries ? await store.get(op.table, id) : before;
    const result = op.delete ? await remove(store, op, writer, held) : await change(store, op, writer, id, held);
    if (result) { await store.keepOp(op.opId, result); return result; }
  }
  return {status: 'busy'};   // not kept, so the same op can be pushed again
}

/** Applies one push, op by op in order. With `full` (limits.js) only deletes are applied; any other new op is 'refused' 'full' and can be pushed again. -> [{opId, status: 'ok' | 'gone' | 'taken' | 'refused' | 'busy' | 'invalid', id, rev, kept, why}]. */
export async function push(store, ops, {writer, full = false} = {}) {
  if (!PUSHERS.includes(writer)) throw new Error('who is pushing?');
  const results = [];
  for (const op of ops) {
    let result;
    try {
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(op?.opId ?? '') || op.table === 'conflicts' || !Number.isInteger(op.base) || (!op.delete && (!op.set || typeof op.set !== 'object'))) throw new BadRecord('bad op');
      const why = barred(op) ?? (full && !op.delete && !(await store.opResult(op.opId)) ? 'full' : null);
      // Not kept under the opId: a later version of the site may take it.
      result = why ? {status: 'refused', why} : await one(store, op, writer);
      // A list row is kept under a keyed id (account-store.js place()); the computer goes on calling it by its own, sealed inside the record for the phone.
      if (op.table === 'lists' && result.id) result = {...result, id: op.id};
    } catch (error) {
      result = {status: error instanceof BadRecord ? 'invalid' : 'busy'};   // 'busy' is not kept: the computer pushes it again
    }
    results.push({opId: op?.opId, ...result});
  }
  return results;
}
