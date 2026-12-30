// No route returns a secret of the vault: only shared/store/vault.js holds its wrapping secret, and nothing that answers a request can open it.
import assert from 'node:assert/strict';
import {existsSync, readFileSync, readdirSync} from 'node:fs';
import {join, relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';

const root = fileURLToPath(new URL('../../', import.meta.url));
const walk = dir => (existsSync(dir) ? readdirSync(dir, {withFileTypes: true}).flatMap(e => (e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.js') ? [join(dir, e.name)] : [])) : []);
const code = ['shared', 'api', 'admin', 'workers'].flatMap(folder => walk(join(root, folder))).map(file => ({name: relative(root, file), text: readFileSync(file, 'utf8')}));
// Who may import the vault. A new caller is added here by name, after checking it cannot put a secret into an answer or a log.
const CALLERS = [];

const readsKek = files => files.filter(f => /\bVAULT_KEK\b/.test(f.text)).map(f => f.name);
// The store's own vault.js, by path: from anywhere as store/vault.js, or from a neighbour in shared/store/ as ./vault.js.
const importsVault = files => files.filter(f => [...f.text.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)]
  .some(([, path]) => /(^|\/)store\/vault\.js$/.test(path) || (path === './vault.js' && f.name.startsWith('shared/store/')))).map(f => f.name);

test('only the vault reads its wrapping secret', () => {
  assert.deepEqual(readsKek(code), ['shared/store/vault.js']);
});

test('nothing that answers a request can reach a secret', () => {
  assert.deepEqual(importsVault(code), CALLERS);
});

test('the check sees a route that reaches in', () => {
  assert.deepEqual(importsVault([{name: 'api/x.js', text: "import {secretFor} from '../shared/store/vault.js';"}]), ['api/x.js']);
  assert.deepEqual(importsVault([{name: 'shared/store/x.js', text: "const v = await import('./vault.js');"}]), ['shared/store/x.js']);
  assert.deepEqual(importsVault([{name: 'api/y.js', text: "import {a} from '../shared/notify-vault.js';"}]), []);
  assert.deepEqual(readsKek([{name: 'api/x.js', text: 'return Response.json({k: env.VAULT_KEK});'}]), ['api/x.js']);
});
