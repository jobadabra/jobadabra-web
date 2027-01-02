// "Always on is off" for an account whose data is on our servers: nothing goes out by itself, and nothing is deleted (owner's words, 2 Jan 2027: "Always on is off. Your data stays on our servers.").
// Off = the schedule says 'off' and the account has moved or is moving. Only an account shared/store/gate.js holdsStore names can move, so everyone else is answered false without a question.
// Both throw when the database or the store does not answer: a caller that is about to send or start treats that as off. Guard: test/unit/api/ready/ready-off.test.js.
import {readAccount} from '../pro.js';
import {anyStoreHolder, holdsStore} from './gate.js';
import {heldThere} from './only-copy.js';
import {hasStore} from './place.js';

export async function offThere(env, account) {
  if (!hasStore(env) || !account || !holdsStore(env, account)) return false;
  const row = await env.STATS.prepare('SELECT state FROM hosted_schedules WHERE account = ?').bind(account).first();
  return row?.state === 'off' && !!await heldThere(env, account);
}

export async function installOff(env, install) {
  if (!hasStore(env) || !anyStoreHolder(env)) return false;
  return offThere(env, (await readAccount(env, install))?.id);
}
