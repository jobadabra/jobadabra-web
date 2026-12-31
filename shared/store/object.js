// The Durable Object of one account's store (spec "Where data lives"): the database, the sync rules and deletion, behind one internal request from api/store-sync.js.
// Invariants: only that route reaches it (shared/store/place.js), and it has checked who is asking, the switch and the consent; here the computer must also be the writer, and no data is
// read or written without the account's key, which is not made before the owner has confirmed the secrets are saved (keys.js). Deleting needs no key.
// Taking the yes to the store back (close) deletes everything without the trust a delete from the sync route needs: nothing is held without a yes.
// One request at a time: a sync awaits the buckets, and one overtaken by a deletion would rebuild what was just deleted. So the consent is asked again here, in turn, and taken back only
// after the computer is known to be trusted. Anything else that deletes a store must come through this object.
// Guard: test/unit/api/store-sync.test.js.
import {keepFile, readFile, removeFile} from './account-files.js';
import {AccountStore, BadRecord} from './account-store.js';
import {agreed, withdraw} from './consent.js';
import {eraseStore} from './erase.js';
import {codecFrom, createKey, loadKey} from './keys.js';
import {tellOwner} from './notice.js';
import {migrate} from './schema.js';
import {phoneLists} from './phone-lists.js';
import {push} from './sync.js';
import {takeover} from './takeover.js';

export const PAGE = 100;   // records can be 1 MB each: a page stays small
const json = (status, body) => Response.json(body, {status});

const taken = () => json(409, {ok: false, error: 'taken'});   // another computer is the writer, or none was named
export class AccountStoreObject {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.last = Promise.resolve();
  }

  async fetch(request) {
    const about = request.headers.get('x-file');   // set by api/store-file.js: the body is then the file's bytes
    const asked = about ? {...JSON.parse(decodeURIComponent(about)), bytes: new Uint8Array(await request.arrayBuffer())} : await request.json();
    const turn = this.last.then(() => this.answer(asked));
    this.last = turn.catch(() => {});
    return turn;
  }

  async answer({account, writer, install, erase, close, ops = [], since = 0, versions, phone, allow, read, known, file, bytes, takeover: take}) {
    try {
      if (read) return await this.read(account, read, versions);
      if (close) return await this.close(account, install);
      if (take) {
        if (!writer) return taken();
        return (await agreed(this.env, account, 'store', versions)) ? await takeover(this.env, this.state.storage, {account, writer, install, ...take}) : json(403, {ok: false, error: 'no consent'});
      }
      if (erase) return await this.erase(account, writer, install);
      // Taking a phone's access away is open to any computer of the account; everything else is the one writer's (no writer headers: nobody's).
      const revoke = !!phone && allow === false;
      if (!revoke && !writer) return taken();
      if (!revoke && !(await agreed(this.env, account, 'store', versions))) return json(403, {ok: false, error: 'no consent'});
      const codec = await codecFrom(await createKey(this.env, account, 'data', this.env.STORE_KEK));
      const store = new AccountStore(this.state.storage, codec);
      const id = store.storeId();
      // A computer names the store it said yes to. Another one here means it was deleted and started again: nothing is taken in or handed out, and it does not become trusted.
      if (known && known !== id) return json(409, {ok: false, error: 'store changed', store: id});
      if (!revoke && !(await store.trust(writer))) return taken();
      if (file) return await this.file(account, codec, store, {...file, bytes}, id);
      if (phone) {
        store.phone(phone, allow);
        return json(200, {ok: true});
      }
      const results = await push(store, ops, {writer: 'mac'});
      // `where`: for the staging check only (STORE_SAYS_WHERE, set by tools/staging-config.mjs). `ctx.id.jurisdiction` is the runtime's own property of this running object, documented since 26 Mar 2026:
      // https://developers.cloudflare.com/durable-objects/api/id/#jurisdiction ("The same value is available inside the Durable Object via ctx.id.jurisdiction").
      return json(200, {ok: true, store: id, ...(this.env.STORE_SAYS_WHERE === 'yes' ? {where: this.state.id?.jurisdiction ?? null} : {}), results, ...await store.changes(since, PAGE)});
    } catch (error) {
      console.error(`store not answered: ${error.message}`);
      return json(503, {ok: false, error: 'later'});
    }
  }

  // An allowed phone's read. It makes no key, trusts no computer and hands out the three lists only.
  async read(account, {phone, after, found}, versions) {
    if (!(await agreed(this.env, account, 'store', versions))) return json(403, {ok: false, error: 'no consent'});
    const key = await loadKey(this.env, account, 'data', this.env.STORE_KEK);
    if (!key) return json(403, {ok: false, error: 'no consent'});
    const store = new AccountStore(this.state.storage, await codecFrom(key));
    if (!store.phoneAllowed(phone)) return json(403, {ok: false, error: 'not allowed'});
    const {rev, made, language, items} = await phoneLists(store, found);
    return json(200, {ok: true, store: store.storeId(), rev, full: rev !== after, made, language, items: rev === after ? [] : items});
  }

  // The yes to the store was taken back (api/store-consent.js, which recorded it): everything goes, whichever of the account's computers asked.
  async close(account, install) {
    const rows = query => this.state.storage.sql.exec(query).toArray();
    const held = rows("SELECT 1 AS x FROM sqlite_master WHERE name = 'trusted'").length && rows('SELECT 1 AS x FROM trusted LIMIT 1').length;   // no computer ever wrote: there was no copy to tell of
    const {files} = await eraseStore(this.env, account, () => this.emptied(held, install));
    return json(200, {ok: true, files});
  }

  // Why (review of #914): the mail goes as soon as the database is emptied (its keys are already gone). Told after the files, one failed cleanup lost it: the retry finds nothing to tell of.
  async emptied(held, install) {
    await this.state.storage.deleteAll();
    if (held) await tellOwner(this.env, 'store-deleted', install);
  }

  async file(account, codec, store, {action, id, app, name, bytes, base}, storeId) {
    try {
      const done = made => (made.moved === undefined ? json(200, {ok: true, store: storeId, ...made}) : json(409, {ok: false, error: 'moved', rev: made.moved}));
      if (action === 'put') return done(await keepFile(this.env, account, codec, store, {app, name, bytes, base}, {writer: 'mac'}));
      if (action === 'delete') { const gone = await removeFile(this.env, account, store, id, {writer: 'mac', base}); return gone ? done(gone) : json(404, {ok: false, error: 'no such file'}); }
      const held = await readFile(this.env, account, codec, store, id);
      return held ? new Response(held, {headers: {'content-type': 'application/octet-stream'}}) : json(404, {ok: false, error: 'no such file'});
    } catch (error) {
      if (error instanceof BadRecord) return json(400, {ok: false, error: 'bad file'});
      throw error;
    }
  }

  // Trust is read from the database itself, which needs no key; a store whose key is already gone can still be emptied.
  async erase(account, writer, install) {
    const storage = this.state.storage;
    migrate(storage);
    const any = storage.sql.exec('SELECT writer, secret FROM trusted').toArray();
    if (any.length && !any.some(row => row.writer === writer?.id && row.secret === writer.secret)) return taken();
    await withdraw(this.env, account, 'store');   // first, so nothing is made again; a failure here deletes nothing and says so
    const {files} = await eraseStore(this.env, account, () => this.emptied(any.length, install));
    return json(200, {ok: true, files});
  }
}
