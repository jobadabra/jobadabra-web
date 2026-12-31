// The Durable Object of one account's store (spec "Where data lives"): the database, the sync rules and deletion, behind one internal request from api/store-sync.js.
// Invariants: only that route reaches it (shared/store/place.js), and it has checked who is asking, the switch and the consent; here the computer must also be trusted, and no data is
// read or written without the account's key, which is not made before the owner has confirmed the secrets are saved (keys.js). Deleting needs no key.
// Taking the yes to the store back (close) deletes everything without the trust a delete from the sync route needs: nothing is held without a yes.
// One request at a time: a sync awaits the buckets, and one overtaken by a deletion would rebuild what was just deleted. So the consent is asked again here, in turn, and taken back only
// after the computer is known to be trusted. Anything else that deletes a store must come through this object.
// Guard: test/unit/api/store-sync.test.js.
import {AccountStore} from './account-store.js';
import {agreed, withdraw} from './consent.js';
import {eraseStore} from './erase.js';
import {codecFrom, createKey, loadKey} from './keys.js';
import {migrate} from './schema.js';
import {phoneLists} from './phone-lists.js';
import {push} from './sync.js';

export const PAGE = 100;   // records can be 1 MB each: a page stays small
const json = (status, body) => Response.json(body, {status});

export class AccountStoreObject {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.last = Promise.resolve();
  }

  async fetch(request) {
    const asked = await request.json();
    const turn = this.last.then(() => this.answer(asked));
    this.last = turn.catch(() => {});
    return turn;
  }

  async answer({account, install, erase, close, forget, drop, ops = [], since = 0, versions, phone, allow, read}) {
    try {
      if (read) return await this.read(account, read, versions);
      if (drop) return await this.drop(account);
      if (close) return await this.close(account);
      if (erase) return await this.erase(account, install);
      if (!forget && !(phone && allow === false) && !(await agreed(this.env, account, 'store', versions))) return json(403, {ok: false, error: 'no consent'});
      const codec = await codecFrom(await createKey(this.env, account, 'data', this.env.STORE_KEK));
      const store = new AccountStore(this.state.storage, codec);
      if (!(await store.trust(install))) return json(403, {ok: false, error: 'not trusted'});
      if (phone) {
        store.phone(phone, allow);
        return json(200, {ok: true});
      }
      if (forget) {
        await withdraw(this.env, account, 'sensitive');   // first, so nothing is stored again; a failure here removes nothing and says so
        return json(200, {ok: true, removed: await store.dropSensitive()});
      }
      const results = await push(store, ops, {writer: 'mac', sensitive: await agreed(this.env, account, 'sensitive', versions)});
      return json(200, {ok: true, results, ...await store.changes(since, PAGE)});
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
    return json(200, {ok: true, rev, full: rev !== after, made, language, items: rev === after ? [] : items});
  }

  // The yes to sensitive details was taken back (api/store-consent.js): removing needs no trust and makes no key.
  async drop(account) {
    const key = await loadKey(this.env, account, 'data', this.env.STORE_KEK);
    if (!key) return json(200, {ok: true, removed: 0});
    return json(200, {ok: true, removed: await new AccountStore(this.state.storage, await codecFrom(key)).dropSensitive()});
  }

  // The yes to the store was taken back (api/store-consent.js, which recorded it): everything goes, whichever of the account's computers asked.
  async close(account) {
    const {files} = await eraseStore(this.env, account, () => this.state.storage.deleteAll());
    return json(200, {ok: true, files});
  }

  // Trust is read from the database itself, which needs no key; a store whose key is already gone can still be emptied.
  async erase(account, install) {
    const storage = this.state.storage;
    migrate(storage);
    const any = storage.sql.exec('SELECT install FROM trusted').toArray();
    if (any.length && !any.some(row => row.install === install)) return json(403, {ok: false, error: 'not trusted'});
    await withdraw(this.env, account, 'store');   // first, so nothing is made again; a failure here deletes nothing and says so
    const {files} = await eraseStore(this.env, account, () => storage.deleteAll());
    return json(200, {ok: true, files});
  }
}
