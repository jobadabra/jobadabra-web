// POST /api/ready/send: a computer asks the one Send record right before it presses, and tells it how the press ended (shared/store/send-record.js).
// Contract: docs/superpowers/specs/2027-01-01-one-send-record.md "What a sender asks, and every answer".
// Design: while the old locks stand, one call asks both: the record first, in one step, then /api/ready/lock's own function. What the old lock refuses is taken back from the record, by this press's own id.
// Invariants: a Send needs a yes from both; a word about one press frees the old lock only when the record holds no other press of the job that may have gone; only the machine that asked may say `nothing_pressed`.
// Guard: test/unit/api/ready/ready-send.test.js.
import {readAccount} from '../shared/pro.js';
import {answerPress, askToSend, pressEnded, pressedAnyway, pressesOf} from '../shared/store/send-record.js';
import {carryOver, lock, movedRefusal, recordOn} from './ready-lock.js';

const HOW = ['sent', 'nothing_pressed', 'moved_on', 'form_open', 'no_word'];
const JOB = /^[\w.:-]{1,64}$/, UUID = /^[0-9a-f-]{36}$/;
const reply = (status, body = {}) => ({status, body: {ok: status === 200, ...body}});
const later = () => reply(503, {why: 'later'});

const where = (row, device) => (row.device === device ? 'here' : row.device === 'server' ? 'server' : row.device.startsWith('phone') ? 'phone' : row.word === 'browser' ? 'browser' : 'computer');
const attemptOf = (env, install, job) => env.STATS.prepare('SELECT session, attempt, ended FROM ready_attempts WHERE install = ? AND job = ?').bind(install, job).first();

/** `writer`: the machine's own identity (api/store-sync.js writerOf), not the install id, which is copied with the app's data. -> {status, body} */
export async function send(env, install, writer, given, now = new Date(), token = null) {
  if (!writer) return reply(400, {error: 'no writer'});
  let account;
  try { account = (await readAccount(env, install))?.id || ''; } catch { return later(); }
  if (!account) return reply(401, {error: 'no account'});
  if (!recordOn(env, account)) return reply(404, {error: 'not found'});   // the app goes on with /api/ready/lock alone
  if (given?.do === 'ask') {
    const refused = await movedRefusal(env, install, token, now).catch(() => later());
    if (refused) return refused;
  }
  try {
    return await asked(env, install, account, `computer:${writer.secret.slice(0, 32)}`, given || {}, now);
  } catch (error) {
    if (error instanceof TypeError) return reply(400, {error: 'bad request'});
    console.error(`send route: ${error.message}`);
    return later();
  }
}

async function asked(env, install, account, device, given, now) {
  const {do: what, press, names, job} = given;
  if (what === 'list') {
    const presses = await pressesOf(env, account, names);
    return reply(200, {presses: presses.map(row => ({press: row.press, state: row.state, where: where(row, device), word: row.word, at: row.at}))});
  }
  if (!UUID.test(String(press || ''))) return reply(400, {error: 'bad press'});
  if (what === 'answer') return answer(env, install, account, given, now);
  if (!JOB.test(String(job || ''))) return reply(400, {error: 'bad job'});
  if (what === 'ask') return ask(env, install, account, device, given, now);
  if (what === 'pressed') {
    await pressedAnyway(env, account, {press, names, device}, now);
    const told = await lock(env, install, {do: 'told', job, attempt: press, ended: 'no_word'}, now, {recorded: true});
    return told.status === 200 ? reply(200) : later();
  }
  if (what === 'ended') return ended(env, install, account, device, given, now);
  return reply(400, {error: 'bad do'});
}

async function ask(env, install, account, device, {press, names, by, job, turn}, now) {
  if (!(Number.isInteger(turn) && turn > 0)) return reply(400, {error: 'bad turn'});
  await carryOver(env, account, install, job, names, now);   // a Send made before the switch on another computer
  const got = await askToSend(env, account, {press, names, device, by}, now);
  if (!got.ok) {
    if (got.why === 'later') return later();
    return reply(409, got.press ? {why: got.why, press: got.press, where: where({device: got.device, word: ''}, device), at: got.at} : {why: got.why});
  }
  const takeBack = () => pressEnded(env, account, {press, names, device, how: 'nothing_pressed'}, now);
  // The old lock knows one attempt per job, and lets the same one go again only after "nothing was pressed": so the new press takes that name there.
  const held = await attemptOf(env, install, job);
  const attempt = held?.ended === 'not_taken' ? held.attempt : press;
  const old = await lock(env, install, {do: 'send', job, turn, attempt, person: by === 'person'}, now, {recorded: true});
  if (old.status === 200) return reply(200, {until: got.until});
  await takeBack();
  if (old.status === 503) return later();
  if (old.body.error !== 'already') return reply(old.status, {why: old.body.error});
  const state = old.body.sent?.state;
  return reply(409, {why: state === 'submitted' ? 'sent' : state === 'not_submitted' ? 'not_sent' : 'open', press: old.body.sent?.attempt || held?.attempt || press, where: 'computer', at: ''});
}

async function ended(env, install, account, device, {press, names, job, how}, now) {
  if (!HOW.includes(how)) return reply(400, {error: 'bad how'});
  await pressEnded(env, account, {press, names, device, how}, now);
  const presses = await pressesOf(env, account, names), mine = presses.find(row => row.press === press);
  // Refused by the record (another machine's press, or one since settled): the old lock is not told either. Nor while another press may have gone: its attempt is the one the old lock holds.
  if (how === 'nothing_pressed' && (mine?.state !== 'nothing_pressed' || presses.some(row => row.state === 'open' || row.state === 'sent'))) return reply(200);
  const held = await attemptOf(env, install, job);
  const told = await lock(env, install, {do: 'told', job, attempt: held?.attempt || press, ended: how === 'sent' ? 'confirmed' : how === 'nothing_pressed' ? 'not_taken' : how}, now, {recorded: true});
  return told.status === 200 ? reply(200) : later();
}

/** The person's answer. `job`, when the app has it, settles the old lock too; a press only the old lock knows is answered there. */
async function answer(env, install, account, {press, sent, job}, now) {
  if (typeof sent !== 'boolean') return reply(400, {error: 'bad answer'});
  if (job !== undefined && !JOB.test(String(job))) return reply(400, {error: 'bad job'});
  const got = await answerPress(env, account, {press, sent}, now);
  if (!got.ok && got.why !== 'unknown') return reply(409, {why: got.why});
  if (!job) return got.ok ? reply(200) : reply(409, {why: 'unknown'});
  const old = await lock(env, install, {do: 'answer', job, sent, attempt: press}, now, {recorded: true});
  if (old.status === 200) return reply(200);
  if (old.status === 503) return later();
  if (got.ok) return reply(200);   // the record has it; the old lock holds nothing this answer is about
  return reply(409, {why: old.body.error === 'sending' ? 'young' : old.body.error === 'settled' ? 'sent' : 'unknown'});
}
