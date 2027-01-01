// Whether an account's data on our servers is, or may be, the only whole copy of it: then nothing empties the store and no yes is taken back.
// Invariants: 'mac' (never moved, or all the way back) is the only state in which it may be emptied; the account's object refuses by itself, so a route added later is covered; a route asks before it
// takes back any yes, and an unanswered question is an error, never "go on". Guard: test/unit/api/hosted-delete-store.test.js.
import {deviceOf} from '../device-token.js';
import {moveOf} from './move.js';
import {hasStore, storeOf} from './place.js';

export const KEPT_HERE = 'Your data is kept on our servers. Move it back to this computer first, then turn Always on off.';   // owner's words, 1 Jan 2027; installed apps show `error` as it is
const MOVING = 'A move of your data is not finished, so nothing was deleted. Finish the move first, then try again.';   // owner's words, 1 Jan 2027

/** Inside the account's object. -> null (it may be emptied) or the refusal, for a 409. */
export function keptHere(storage) {
  const {state, to} = moveOf(storage);
  return state === 'mac' ? null : {ok: false, error: state === 'moving' && to === 'server' ? MOVING : KEPT_HERE, why: state};
}

/** From a route, before anything is deleted or taken back. -> null or the refusal. Throws when the store does not answer. */
export async function heldThere(env, account) {
  if (!hasStore(env)) return null;
  const answer = await storeOf(env, account).fetch('https://store/may-empty', {method: 'POST', body: JSON.stringify({account, mayEmpty: true})});
  const got = await answer.json();
  if (!answer.ok || !got.ok) throw new Error('the store did not say whether it has moved');
  return got.held;
}

const LATER = 'Not saved yet. It is tried again.';

/** A write to what Always on works from (the profile and search, its switch), once the account has moved or is moving: only a signed-in device of the account (`x-account-device`).
 * Why (1 Jan 2027): an old computer with a copy of the app's data passes every check of this computer, and would overwrite these from what it still holds. -> null (go on) or the refusal to answer.
 * No answer about the move, or about the sign-in, writes nothing. Guard: test/unit/api/hosted-moved-write.test.js. */
export async function movedWrite(request, env, account, now = new Date()) {
  // Only this account can move (api/store-move.js); anyone else is exactly as before.
  if (!hasStore(env) || !env.STORE_OWNER_ACCOUNT || account !== env.STORE_OWNER_ACCOUNT) return null;
  const no = (status, error, why) => Response.json({ok: false, error, why}, {status});
  try {
    const held = await heldThere(env, account);
    if (!held) return null;
    const token = (request.headers.get('x-account-device') || '').replace(/^Bearer /, '');
    const got = await deviceOf(new Request('https://store/device', {headers: token ? {authorization: `Bearer ${token}`} : {}}), env, now);
    if (got.state === 'unknown') return no(503, LATER, 'later');
    return got.state === 'ok' && got.account === account ? null : no(409, held.error, held.why);
  } catch (error) {
    console.error(`moved account not checked: ${error.message}`);
    return no(503, LATER, 'later');
  }
}
