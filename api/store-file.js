// A computer's files in its account's server store. POST /api/store/file, the same gates as /api/store/sync (api/store-sync.js), computer or signed-in device:
// a form {app?, name, file, store?, base?} keeps a file -> {ok, store, id, rev, size}; {action: "get", id} -> the bytes; {action: "delete", id, base?} -> {ok, store, rev}. `base` = the file's rev this computer last saw (0: none): 409 "moved" {rev} when another is there. `store` as in /api/store/sync: 409 "store changed".
// Invariants: the file's name travels in the body, never in the address or a header, towards the account's object too (Workers Logs keeps both); no current yes to the store = nothing kept or handed out; the account's object does the work, in turn with its syncs.
// Guard: test/unit/api/store-file.test.js.
import {agreed, VERSIONS} from '../shared/store/consent.js';
import {FILE_MAX} from '../shared/store/files.js';
import {storeOf} from '../shared/store/place.js';
import {caller} from './store-sync.js';

const json = (status, body) => Response.json(body, {status, headers: {'cache-control': 'no-store'}});

const revision = value => { if (!Number.isInteger(value) || value < 0) throw new Error('bad base'); return value; };

export async function file(request, env, versions = VERSIONS) {
  const {account, writer, refused} = await caller(request, env, 'POST', {devices: true});
  if (refused) return refused;
  if (Number(request.headers.get('content-length')) > FILE_MAX + 64 * 1024) return json(413, {ok: false, error: 'too large'});
  if (!(await agreed(env, account.id, 'store', versions))) return json(403, {ok: false, error: 'no consent'});
  let asked, known, moveId, bytes = new Uint8Array();
  try {
    if ((request.headers.get('content-type') || '').startsWith('multipart/form-data')) {
      const form = await request.formData(), sent = form.get('file');
      if (sent.size > FILE_MAX) return json(413, {ok: false, error: 'too large'});
      bytes = new Uint8Array(await sent.arrayBuffer());
      asked = {action: 'put', app: String(form.get('app') || ''), name: String(form.get('name') || '')};
      known = String(form.get('store') || '') || undefined;
      moveId = String(form.get('move') || '') || undefined;
      if (form.has('base')) asked.base = revision(Number(form.get('base')));
    } else {
      const {action, id, store, base, move} = await request.json();
      moveId = typeof move === 'string' ? move : undefined;
      known = typeof store === 'string' ? store : undefined;
      if (!['get', 'delete'].includes(action) || typeof id !== 'string') throw new Error('bad body');
      asked = {action, id, ...(base === undefined ? {} : {base: revision(base)})};
    }
  } catch { return json(400, {ok: false, error: 'bad body'}); }
  const body = new FormData();
  body.set('about', JSON.stringify({account: account.id, writer, versions, known, moveId, file: asked}));
  body.set('bytes', new Blob([bytes]));
  return storeOf(env, account.id).fetch('https://store/file', {method: 'POST', body});
}
