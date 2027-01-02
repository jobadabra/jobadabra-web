// "Apply" pressed on the iPhone for an account that lives here: the request is kept in one record, settings/phone_apply, until a computer of the account takes it. Nothing here fills or sends.
// {computers: {<device>: when it last said it can take an Apply}, asks: {<job code>: {at, op, state: 'asked' | 'taken' | 'no' | 'done', why?, by?}}}
// 'done': it started. The phone is told nothing of it (its Applying row speaks); it is kept so that a late Undo is not answered as taken back.
// Invariants: every change is made inside the account's object, one request at a time, so only one computer can take a press; the same press again changes nothing;
// an Apply nobody started within 3 days is over; a press a computer took or started cannot be undone; a taken job is not asked again within its 3 days, a started one only by a new press. Guard: test/unit/shared/store/phone-apply.test.js.

export const APPLY_MS = 3 * 86400_000;
export const READY_MS = 14 * 86400_000;
export const REFUSALS = ['sent', 'closed', 'dismissed', 'eligible', 'setup', 'old', 'other'];
const ID = 'phone_apply';

const read = async store => (await store.get('settings', ID))?.data ?? {};
const fresh = (ask, now) => now - Date.parse(ask.at) <= APPLY_MS;
const within = (data, now) => Object.fromEntries(Object.entries(data.asks ?? {}).filter(([, ask]) => now - Date.parse(ask.at) <= READY_MS));

async function write(store, data, writer) {
  await store.put('settings', {id: ID, data: {computers: data.computers ?? {}, asks: within(data, store.now().getTime())}}, {writer});
}

/** What the phone is told: `canAsk` (a computer can take an Apply) and, by job code, where an asked job stands. */
export async function phoneAsks(store, now = store.now().getTime()) {
  const data = await read(store);
  const canAsk = Object.values(data.computers ?? {}).some(at => now - Date.parse(at) <= READY_MS);
  const asks = new Map(Object.entries(within(data, now)).filter(([, ask]) => ask.state !== 'done').map(([code, ask]) => [code,
    ask.state !== 'no' && !fresh(ask, now) ? {state: 'no', why: 'old', at: ask.at} : {state: ask.state === 'asked' ? 'waiting' : ask.state, why: ask.why ?? '', at: ask.at}]));
  return {canAsk, asks};
}

/** The phone's press on a job it may ask for. -> {ok: true} | {ok: false, error: 'sent'} (an Undo after a computer took it). */
export async function pressApply(store, {opId, job, what, of}) {
  const data = await read(store), now = store.now(), ask = data.asks?.[job];
  if (what === 'apply') {
    if (ask && ['asked', 'taken'].includes(ask.state) && fresh(ask, now.getTime())) return {ok: true};   // already waiting or taken: never asked a second time
    // A started one ('done') is asked again by a new press: the person may have removed that filling on the computer, which refuses a job that was sent or is still filling.
    if (ask?.op === opId) return {ok: true};   // this press again, after its answer: never asked a second time
    await write(store, {...data, asks: {...data.asks, [job]: {at: now.toISOString(), op: opId, state: 'asked'}}}, 'phone');
    return {ok: true};
  }
  if (!ask || ask.op !== of) return {ok: true};   // nothing of that press is left to take back
  if (ask.state === 'taken' || ask.state === 'done') return {ok: false, error: 'sent'};
  const {[job]: _undone, ...asks} = data.asks;
  await write(store, {...data, asks}, 'phone');
  return {ok: true};
}

/** One call of a signed-in computer (`device`): {list} | {ready} | {claim, at} | {answer, at, result}. -> the answer to send, or null for a body that is none of these. */
export async function computerApply(store, device, asked) {
  const data = await read(store), now = store.now();
  const mine = ask => ask.state === 'taken' && ask.by === device;
  if (asked.list === true) {
    return {ok: true, asks: Object.entries(data.asks ?? {}).filter(([, ask]) => fresh(ask, now.getTime()) && (ask.state === 'asked' || mine(ask))).map(([job, ask]) => ({job, at: ask.at}))};
  }
  if (typeof asked.ready === 'boolean') {
    const {[device]: _own, ...others} = data.computers ?? {};
    await write(store, {...data, computers: asked.ready ? {...others, [device]: now.toISOString()} : others}, 'mac');
    return {ok: true};
  }
  const code = asked.claim ?? asked.answer, ask = data.asks?.[code], same = !!ask && ask.at === asked.at;
  const keep = next => write(store, {...data, asks: {...data.asks, [code]: next}}, 'mac');
  if (typeof asked.claim === 'string') {
    const won = same && fresh(ask, now.getTime()) && (ask.state === 'asked' || mine(ask));
    if (won && ask.state === 'asked') await keep({...ask, state: 'taken', by: device});
    return {ok: true, mine: won};
  }
  if (typeof asked.answer !== 'string' || !['done', 'later', ...REFUSALS].includes(asked.result)) return null;
  if (!same || !(ask.state === 'asked' || mine(ask))) return {ok: true};   // another computer's, or asked again since
  const {by: _by, ...bare} = ask;
  if (asked.result === 'later') await keep({...bare, state: 'asked'});
  else if (asked.result === 'done') await keep({...bare, state: 'done'});
  else await keep({...bare, state: 'no', why: asked.result});
  return {ok: true};
}
