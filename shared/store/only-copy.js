// Whether an account's data on our servers is, or may be, the only whole copy of it: then nothing empties the store and no yes is taken back.
// Invariants: 'mac' (never moved, or all the way back) is the only state in which it may be emptied; the account's object refuses by itself, so a route added later is covered; a route asks before it
// takes back any yes, and an unanswered question is an error, never "go on". Guard: test/unit/api/hosted-delete-store.test.js.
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
