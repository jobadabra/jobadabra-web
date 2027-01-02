// The Durable Object of one account's store (spec "Where data lives"): the database, the sync rules and deletion, behind one internal request from api/store-sync.js.
// Invariants: only that route reaches it (shared/store/place.js), and it has checked who is asking, the switch and the consent; here the computer must also be the writer, and no data is
// read or written without the account's key, which is not made before the owner has confirmed the secrets are saved (keys.js). Deleting needs no key.
// Taking the yes to the store back (close) deletes everything without the trust a delete from the sync route needs: nothing is held without a yes.
// One request at a time: a sync awaits the buckets, and one overtaken by a deletion would rebuild what was just deleted. So the consent is asked again here, in turn, and taken back only
// after the computer is known to be trusted. Anything else that deletes a store must come through this object.
// Why (1 Jan 2027): after a move the database is the only whole copy, so neither close nor erase empties a store that has moved or is moving (only-copy.js).
// Guard: test/unit/api/store-sync.test.js.
import {keepFile, readFile, removeFile} from './account-files.js';
import {dropFills} from './fill-drop.js';
import {AccountStore, BadRecord} from './account-store.js';
import {computerApply} from './phone-apply.js';
import {act} from './act.js';
import {agreed, withdraw} from './consent.js';
import {eraseStore} from './erase.js';
import {codecFrom, codecOf, createKey, loadKey} from './keys.js';
import {databaseFull, jobRoom, overLimit} from './limits.js';
import {tellOwner} from './notice.js';
import {gate, moveOf, moving} from './move.js';
import {keptHere} from './only-copy.js';
import {migrate} from './schema.js';
import {phoneJob} from './phone-job.js';
import {phoneLists} from './phone-lists.js';
import {prepareRun} from './prepare-run.js';
import {running} from './run.js';
import {push} from './sync.js';
import {takeover} from './takeover.js';

// Which class of writer a signed-in device is in a row (account-store.js WRITERS): every kind is named, so a new one is placed on purpose.
const CLASS_OF = {mac: 'mac', windows: 'mac', linux: 'mac', iphone: 'phone'};
export const PAGE = 100;   // records can be 1 MB each: a page stays small
const json = (status, body) => Response.json(body, {status});

const taken = () => json(409, {ok: false, error: 'taken'});   // another computer is the writer, or none was named
const tooMany = seconds => Response.json({ok: false, error: 'too many'}, {status: 429, headers: {'retry-after': String(seconds)}});
const full = () => json(507, {ok: false, error: 'full'});
export class AccountStoreObject {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.last = Promise.resolve();
    this.minutes = new Map();
    this.built = {};   // the phone's list as last built (phone-lists.js)
  }

  async fetch(request) {
    // api/store-file.js sends a form (the file's bytes, and what is asked about it); every other route sends JSON. Never a header: Workers Logs keeps those, and a file's name is personal.
    let asked;
    if ((request.headers.get('content-type') || '').startsWith('multipart/form-data')) {
      const form = await request.formData();
      asked = {...JSON.parse(form.get('about')), bytes: new Uint8Array(await form.get('bytes').arrayBuffer())};
    } else asked = await request.json();
    const turn = this.last.then(() => this.answer(asked));
    this.last = turn.catch(() => {});
    return turn;
  }

  async answer({account, writer, install, erase, close, ops = [], since = 0, versions, phone, allow, read, known, claim, finish, notSent, held, here, away, file, bytes, takeover: take, acting, applying, move, moveId, runs, where, prepare, allowed, mayEmpty, unfill}) {
    try {
      if (where) return json(200, {ok: true, state: moveOf(this.state.storage).state});
      if (allowed) return json(200, {ok: true, allowed: await this.phoneSees(account, allowed, versions)});
      if (prepare) return await prepareRun(this.env, this.state.storage, account, prepare, versions);
      if (mayEmpty) return json(200, {ok: true, held: keptHere(this.state.storage)});
      if (unfill) return await this.unfill(account);
      if (acting) return await this.press(account, acting, versions);
      if (applying) return writer?.device ? await this.applying(account, writer.device, applying, versions) : taken();
      if (read) return await this.read(account, read, versions);
      if (claim || finish || notSent || held || here || away) return await this.handover(account, {claim, finish, notSent, held, here, away, known}, versions);
      if (close) return await this.close(account, install);
      if (move) return writer?.device ? await this.move(account, writer, move, versions) : taken();
      if (runs) return await this.run(account, runs, versions);
      if (take) {
        if (!writer) return taken();
        const closed = gate(this.state.storage, {}, this.clock());
        if (closed) return closed;
        return (await agreed(this.env, account, 'store', versions)) ? await takeover(this.env, this.state.storage, {account, writer, install, ...take}) : json(403, {ok: false, error: 'no consent'});
      }
      if (erase) return await this.erase(account, writer, install);
      // Taking a phone's access away is open to any computer of the account; everything else is the one writer's (no writer headers: nobody's).
      const revoke = !!phone && allow === false;
      if (!revoke && !writer) return taken();
      if (!revoke && !(await agreed(this.env, account, 'store', versions))) return json(403, {ok: false, error: 'no consent'});
      // A take-back never makes a key: with none there is nothing held to remove.
      const codec = await codecOf(this.env, account, {create: !revoke});
      if (!codec) return json(200, {ok: true});
      const store = new AccountStore(this.state.storage, codec);
      const id = store.storeId();
      // A computer names the store it said yes to. Another one here means it was deleted and started again: nothing is taken in or handed out, and it does not become trusted.
      if (known && known !== id) return json(409, {ok: false, error: 'store changed', store: id});
      // Where the account's data lives decides who may read or write (move.js). Taking a phone's access away, handled above, is always open.
      const closed = revoke ? null : gate(this.state.storage, {device: writer.device, given: moveId}, this.clock());
      if (closed) return closed;
      // A signed-in device needs no claim: any device of the account may write. The older one-writer rule stays for computers without a token.
      if (!revoke && !writer.device && !(await store.trust(writer, {claim: !phone || !!known}))) return taken();
      const pusher = writer?.device ? CLASS_OF[writer.kind] : 'mac';
      if (!pusher) return json(400, {ok: false, error: 'unknown device kind'});
      const deleting = file ? file.action === 'delete' : ops.length > 0 && ops.every(op => op?.delete);
      const wait = revoke || deleting ? 0 : overLimit(this.state.storage, this.minutes, writer?.device ? `device:${writer.device}` : 'computer');
      if (wait) return tooMany(wait);
      if (file) return await this.file(account, codec, store, {...file, bytes}, id, pusher);
      if (phone) {
        store.phone(phone, allow);
        return json(200, {ok: true});
      }
      // A move is asked its size before it starts (move.js); the slack is for what came in since. One that did not say is capped all the same.
      const room = jobRoom(this.env, this.state.storage, account, {slack: moveOf(this.state.storage).state === 'moving' ? 0.1 : 0});
      const results = await push(store, ops, {writer: pusher, full: databaseFull(this.state.storage), room});
      if (ops.some(op => op?.delete)) await dropFills(this.env, account, store, {gone: true});
      // `where`: for the staging check only (STORE_SAYS_WHERE, set by tools/staging-config.mjs). `ctx.id.jurisdiction` is the runtime's own property of this running object, documented since 26 Mar 2026:
      // https://developers.cloudflare.com/durable-objects/api/id/#jurisdiction ("The same value is available inside the Durable Object via ctx.id.jurisdiction").
      return json(200, {ok: true, store: id, ...(this.env.STORE_SAYS_WHERE === 'yes' ? {where: this.state.id?.jurisdiction ?? null} : {}), results, ...await store.changes(since, PAGE)});
    } catch (error) {
      console.error(`store not answered: ${error.message}`);
      return json(503, {ok: false, error: 'later'});
    }
  }

  clock() { return new Date(); }

  // A move of the account's data, asked by a signed-in device (api/store-move.js).
  async move(account, writer, given, versions) {
    migrate(this.state.storage);   // the request count lives in the database
    const wait = overLimit(this.state.storage, this.minutes, `device:${writer.device}`);
    if (wait) return tooMany(wait);
    const codec = await codecFrom(await createKey(this.env, account, 'data', this.env.STORE_KEK));
    const done = await moving(this.env, this.state.storage, account, given, writer.device, () => new AccountStore(this.state.storage, codec).storeId(), this.clock());
    if (done.ok && given.do === 'commit' && moveOf(this.state.storage).state === 'mac') {   // moved back: a run still going on ends first, so nothing of it is written after
      this.state.storage.sql.exec('DELETE FROM runs');
      await dropFills(this.env, account, new AccountStore(this.state.storage, codec));
    }
    return done;
  }

  // The yes to preparing was taken back: no filled form stays, and no fill run goes on. Without a key there is nothing held.
  async unfill(account) {
    const key = await loadKey(this.env, account, 'data', this.env.STORE_KEK);
    if (!key) return json(200, {ok: true});
    migrate(this.state.storage);
    this.state.storage.sql.exec("DELETE FROM runs WHERE kind = 'fill'");
    await dropFills(this.env, account, new AccountStore(this.state.storage, await codecFrom(key)));
    return json(200, {ok: true});
  }

  // A run on our server (api/store-run.js). The yes is asked again here, in turn.
  async run(account, asked, versions) {
    if (!(await agreed(this.env, account, 'store', versions))) return json(403, {ok: false, error: 'no consent'});
    migrate(this.state.storage);
    const wait = overLimit(this.state.storage, this.minutes, `run:${account}`);
    if (wait) return tooMany(wait);
    const open = async () => { const codec = await codecFrom(await createKey(this.env, account, 'data', this.env.STORE_KEK)); return {codec, store: new AccountStore(this.state.storage, codec)}; };
    return running(this.env, this.state.storage, account, open, asked, this.clock());
  }

  // The handover between the computer and our server (spec "Handover"): the Send claim and when a computer was last seen. Asked by our own routes only, which have checked who is asking.
  async handover(account, {claim, finish, notSent, held, here, away, known}, versions) {
    if (!(await agreed(this.env, account, 'store', versions))) return json(403, {ok: false, error: 'no consent'});
    const store = new AccountStore(this.state.storage, await codecOf(this.env, account, {create: true}));
    // Every answer names the store. A server run passes the one it started on (`known`) at each step and with its claim, in the same turn: another store here (taken over, or started again) and it stops.
    const id = store.storeId(), say = got => json(200, {...got, store: id});
    if (known && known !== id && !finish && !notSent) return json(409, {ok: false, error: 'store changed', store: id});   // how a Send ended is always recorded
    if (claim) return say(await store.claimSend(claim.urlKey, {writer: claim.writer, by: claim.by, attempt: claim.attempt, call: claim.call}));
    if (finish) return say(await store.finishSend(finish.urlKey, finish.claim, finish.state, {attempt: finish.attempt, writer: finish.writer, call: finish.call}));
    if (notSent) return say(await store.answerNotSent(notSent.urlKey, notSent.attempt, notSent.was));
    if (held) return say({ok: true, held: await store.heldClaim(held)});
    if (here) store.computerSeen(here);
    return say({ok: true, lastSeen: store.lastSeen(), ...(away ? {computers: store.computersSeen()} : {})});
  }

  /** Whether a computer has given this phone the view of the account's lists, and the yes to the copy stands. */
  async phoneSees(account, phone, versions) {
    if (!(await agreed(this.env, account, 'store', versions))) return false;
    const codec = await codecOf(this.env, account);
    return !!codec && new AccountStore(this.state.storage, codec).phoneAllowed(phone);
  }

  // A computer's side of the iPhone's Apply (phone-apply.js), for a moved account: one request at a time here, so only one computer can take a press.
  async applying(account, device, asked, versions) {
    if (!(await agreed(this.env, account, 'store', versions))) return json(403, {ok: false, error: 'no consent'});
    const key = await loadKey(this.env, account, 'data', this.env.STORE_KEK);
    if (!key) return json(403, {ok: false, error: 'no consent'});
    const wait = overLimit(this.state.storage, this.minutes, `device:${device}`);
    if (wait) return tooMany(wait);
    const {state} = moveOf(this.state.storage);
    if (state === 'moving') return json(503, {ok: false, error: 'moving'});
    if (state !== 'moved') return json(409, {ok: false, error: 'not here'});
    const done = await computerApply(new AccountStore(this.state.storage, await codecFrom(key)), device, asked);
    return done ? json(200, done) : json(400, {ok: false, error: 'bad body'});
  }

  // An allowed phone's press (act.js). As its read: no key is made, no computer trusted. Only for an account that has moved to this database: until then the computer holds the data and
  // its next push would not know of the press (the move's state, shared/store/move.js).
  async press(account, {phone, opId, job, what, of, when, notes, found}, versions) {
    if (!(await agreed(this.env, account, 'store', versions))) return json(403, {ok: false, error: 'no consent'});
    const codec = await codecOf(this.env, account);
    if (!codec) return json(403, {ok: false, error: 'no consent'});
    const store = new AccountStore(this.state.storage, codec);
    if (!store.phoneAllowed(phone)) return json(403, {ok: false, error: 'not allowed'});
    const wait = overLimit(this.state.storage, this.minutes, `phone:${phone}`);
    if (wait) return tooMany(wait);
    const {state} = moveOf(this.state.storage);
    if (state === 'moving') return json(503, {ok: false, error: 'moving'});
    if (state !== 'moved') return json(409, {ok: false, error: 'not here'});
    const done = await act(store, {opId, job, what, of, when, notes}, {full: databaseFull(this.state.storage), found});
    return json(done.ok ? 200 : {gone: 404, sent: 409, 'bad body': 400}[done.error] || 503, done);
  }

  // An allowed phone's read. It makes no key, trusts no computer and hands out the three lists only.
  async read(account, {phone, after, found}, versions) {
    if (!(await agreed(this.env, account, 'store', versions))) return json(403, {ok: false, error: 'no consent'});
    const where = moveOf(this.state.storage).state;
    if (where === 'moving') return json(503, {ok: false, error: 'moving'});   // half an account is shown to nobody
    const key = await loadKey(this.env, account, 'data', this.env.STORE_KEK);
    if (!key) return json(403, {ok: false, error: 'no consent'});
    const store = new AccountStore(this.state.storage, await codecFrom(key));
    if (!store.phoneAllowed(phone)) return json(403, {ok: false, error: 'not allowed'});
    const wait = overLimit(this.state.storage, this.minutes, `phone:${phone}`);
    if (wait) return tooMany(wait);
    if (found.job) {   // one application's own page (api/store-phone.js)
      const job = await phoneJob(store, found.job, this.env.STATS);
      return job ? json(200, {ok: true, job}) : json(404, {ok: false, error: 'gone'});
    }
    const {rev, made, language, items, board, canAsk} = await phoneLists(store, found, this.clock().getTime(), this.built, this.env.STATS);
    return json(200, {ok: true, ...(where === 'moved' && {moved: true}), store: store.storeId(), rev, full: rev !== after, made, language, items: rev === after ? [] : items, ...(board && {board}), ...(canAsk && {canAsk})});
  }

  // The yes to the store was taken back (api/store-consent.js, which recorded it): everything goes, whichever of the account's computers asked.
  async close(account, install) {
    const only = keptHere(this.state.storage);
    if (only) return json(409, only);
    const rows = query => this.state.storage.sql.exec(query).toArray();
    const held = String(install).startsWith('dev_') || (rows("SELECT 1 AS x FROM sqlite_master WHERE name = 'trusted'").length && rows('SELECT 1 AS x FROM trusted LIMIT 1').length);   // no computer ever wrote: there was no copy to tell of
    const {files} = await eraseStore(this.env, account, () => this.emptied(account, held, install));
    return json(200, {ok: true, files});
  }

  // Why (review of #914): the mail goes as soon as the database is emptied (its keys are already gone). Told after the files, one failed cleanup lost it: the retry finds nothing to tell of.
  async emptied(account, held, install) {
    await this.state.storage.deleteAll();
    this.built = {};   // deleted data is not held on to
    if (held) await tellOwner(this.env, 'store-deleted', install, undefined, account);
  }

  async file(account, codec, store, {action, id, app, name, bytes, base}, storeId, pusher) {
    try {
      const done = made => (made.full ? full() : made.moved === undefined ? json(200, {ok: true, store: storeId, ...made}) : json(409, {ok: false, error: 'moved', rev: made.moved}));
      if (action === 'put' && databaseFull(this.state.storage)) return full();
      if (action === 'put') return done(await keepFile(this.env, account, codec, store, {app, name, bytes, base}, {writer: pusher}));
      if (action === 'delete') { const gone = await removeFile(this.env, account, store, id, {writer: pusher, base}); return gone ? done(gone) : json(404, {ok: false, error: 'no such file'}); }
      const held = await readFile(this.env, account, codec, store, id);
      return held ? new Response(held, {headers: {'content-type': 'application/octet-stream'}}) : json(404, {ok: false, error: 'no such file'});
    } catch (error) {
      if (error instanceof BadRecord) return json(400, {ok: false, error: 'bad file'});
      throw error;
    }
  }

  // Trust is read from the database itself, which needs no key; a store whose key is already gone can still be emptied.
  async erase(account, writer, install) {
    const only = keptHere(this.state.storage);
    if (only) return json(409, only);
    const storage = this.state.storage;
    migrate(storage);
    const any = storage.sql.exec('SELECT writer, secret FROM trusted').toArray();
    if (!writer?.device && any.length && !any.some(row => row.writer === writer?.id && row.secret === writer.secret)) return taken();
    await withdraw(this.env, account, 'store');   // first, so nothing is made again; a failure here deletes nothing and says so
    const {files} = await eraseStore(this.env, account, () => this.emptied(account, any.length || writer?.device, install));
    return json(200, {ok: true, files});
  }
}
