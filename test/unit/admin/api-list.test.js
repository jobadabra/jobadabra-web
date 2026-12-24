// The endpoint list (admin/api-list/, shown at /admin/operations/endpoints) follows the Worker: a route without a row, or a row without a route, fails here.
// Why (24 Dec 2026, owner: "I have no clue what are our endpoints"): the list is only worth reading if it cannot go stale. Every row also says who may call it.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {CALLERS, CLASSES, ROWS, TOPICS, keyOf} from '../../../admin/api-list/index.js';
import {PAGES} from '../../../admin/admin.js';
import {PATH as STORY} from '../../../shared/release-story.js';
import {CALLBACK as GMAIL} from '../../../api/gmail-truto.js';
import {CALLBACK as NOTION} from '../../../api/notion.js';
import {CALLBACK as LINKEDIN} from '../../../api/linkedin.js';
import {CALLBACK as IMPORT} from '../../../api/linkedin-import.js';
import {EVENTS} from '../../../api/gmail-push.js';
import {bodyOf} from '../../../tools/api-protection.mjs';

const root = new URL('../../../', import.meta.url);
const read = file => readFileSync(new URL(file, root), 'utf8');
const router = read('workers/www/index.js');
const WORKER = /^(ai-broker|ready-runner) /;
const site = ROWS.filter(one => !WORKER.test(one.path));
const paths = site.map(one => one.path);
const CONSTANTS = {'gmailTruto.CALLBACK': GMAIL, 'notion.CALLBACK': NOTION, 'linkedin.CALLBACK': LINKEDIN, 'linkedinImport.CALLBACK': IMPORT, 'gmailPush.EVENTS': EVENTS, 'releaseStory.PATH': STORY};
const STATIC = ['/open'];   // a file of website/public the router passes through

// every path the router names: whole paths, and prefixes (ending "/")
function routed() {
  const exact = new Set(), prefix = new Set();
  for (const [, path] of router.matchAll(/pathname === '([^']+)'/g)) exact.add(path);
  for (const [, path] of router.matchAll(/pathname\.startsWith\('([^']+)'\)/g)) prefix.add(path);
  for (const [, name] of router.matchAll(/pathname(?: === |\.startsWith\()([a-zA-Z]+\.[A-Z_]+)\b/g)) {
    assert.ok(CONSTANTS[name], `the router matches ${name}: give this test its value and the list a row`);
    (CONSTANTS[name].endsWith('/') ? prefix : exact).add(CONSTANTS[name]);
  }
  return {exact, prefix};
}
const adminMap = [...router.slice(router.indexOf('const admin = {'), router.indexOf('}[pathname]')).matchAll(/'(\/admin[^']*)':/g)].map(([, path]) => path);

test('every row has one class, a caller, a sentence, its fields and a handler that exists', () => {
  for (const one of ROWS) {
    const at = keyOf(one);
    assert.ok(Object.hasOwn(CLASSES, one.cls), `${at}: class "${one.cls}" is not one of ${Object.keys(CLASSES)}`);
    assert.ok(one.who.every(who => CALLERS[who]), `${at}: callers ${one.who}`);
    assert.ok(one.does.length > 10 && one.takes && one.out, `${at}: does, in and out`);
    assert.ok(existsSync(new URL(one.file, root)), `${at}: ${one.file} is gone`);
    if (one.fn) assert.ok(bodyOf(read(one.file), one.fn), `${at}: ${one.file} has no ${one.fn}`);
  }
  assert.equal(new Set(ROWS.map(keyOf)).size, ROWS.length, 'a row twice');
  assert.equal(new Set(TOPICS.map(([id]) => id)).size, TOPICS.length);
});

test('the committed list carries nothing about protection or limits (this repo is public)', () => {
  for (const one of ROWS) assert.doesNotMatch(`${one.does} ${one.takes} ${one.out}`, /\b(40[139]|429|rate limit|no key|unauthorized|bearer|x-api-key|per day|a day each)\b/i, keyOf(one));
  assert.match(read('admin/api-protection.js'), /PROTECTION = null;/, 'the built protection file must not be committed');
});

test('every route of the Worker is in the list', () => {
  const {exact, prefix} = routed();
  for (const path of exact) assert.ok(paths.includes(path), `${path}: add a row to admin/api-list/ (say who may call it)`);
  for (const path of prefix) assert.ok(paths.some(listed => listed.startsWith(path)), `${path}…: add a row to admin/api-list/`);
  assert.ok(adminMap.length > 40, 'the admin map was not read');
  for (const path of adminMap) assert.ok(PAGES.some(page => page.path === path) || paths.includes(path), `${path}: neither in the admin menu nor in admin/api-list/`);
  assert.equal([...router.matchAll(/\.test\(pathname\)/g)].length, 1, 'a new pattern route (only the media one is known): add its row and teach this test');
});

test('no row names a route that is gone', () => {
  const {exact, prefix} = routed();
  const extra = ['/api/releases', '/api/releases/latest', '/changelog/{version}', '/media/{file}', ...STATIC];   // isReleasesPath, versionIn, the media pattern, a static page
  for (const path of paths) assert.ok(exact.has(path) || [...prefix].some(start => path.startsWith(start)) || extra.includes(path) || adminMap.includes(path), `${path}: the router no longer has it`);
});

const under = (prefix, list) => ROWS.filter(one => one.path.startsWith(prefix)).map(one => one.path.slice(prefix.length)).filter(sub => !list.includes(sub));
const quoted = text => [...text.matchAll(/'([^']+)'/g)].map(([, name]) => name);

test('the forms sub-routes and the phone copy match their dispatchers', () => {
  const ready = read('api/ready.js');
  const subs = new Set([...ready.matchAll(/\bsub === '([^']+)'/g)].map(([, sub]) => sub)
    .concat([...ready.matchAll(/\[([^\]]*)\]\.includes\(sub\)/g)].flatMap(([, list]) => quoted(list))));
  for (const sub of subs) assert.ok(under('/api/ready/', []).includes(sub), `/api/ready/${sub}: add a row`);
  const phones = quoted(/if \(!\[([^\]]*)\]\.includes\(sub\)/.exec(read('api/ready-phone.js'))[1]);
  for (const sub of phones) assert.ok(under('/api/ready/phone/', []).includes(sub), `/api/ready/phone/${sub}: add a row`);
  assert.deepEqual(under('/api/ready/phone/', phones), []);
  const copy = read('api/phone-copy.js');
  for (const [name, cls] of [['COMPUTER', 'app'], ['PHONE', 'phone']]) {
    const table = new RegExp(`\\b${name} = \\{([^}]*)\\}`).exec(copy)[1];
    for (const [, sub, methods] of table.matchAll(/(\w+): \[([^\]]*)\]/g)) {
      const path = `${cls === 'app' ? '/api/app/phone/' : '/api/phone/'}${sub}`, one = ROWS.find(row => row.path === path);
      assert.ok(one, `${path}: add a row`);
      assert.deepEqual([one.methods, one.cls], [quoted(methods), cls], path);
    }
  }
});

test('the list has everything docs/site-routes.json has, with a class that agrees', () => {
  const file = new URL('docs/site-routes.json', root);
  assert.ok(existsSync(file), 'run it in the joined tree (tools/site-run.sh)');
  const listed = JSON.parse(readFileSync(file, 'utf8'));
  const agrees = {webhook: ['webhook'], ci: ['ci', 'owner', 'public'], owner: ['owner'], page: ['public']};   // site-routes.json calls every /admin address a page: those are the owner's here
  for (const {path, prefix, kind} of listed.routes || listed) {
    if (kind === 'retired' || PAGES.some(page => page.path === path) || adminMap.includes(path) && !paths.includes(path)) continue;
    const rows = site.filter(one => one.path === path || (prefix && one.path.startsWith(path)) || one.path.startsWith(`${path.replace(/\/$/, '')}/{`));
    if (kind === 'page' && !rows.length) continue;   // a static page
    assert.ok(rows.length, `${path} (${kind}) is in site-routes.json but not in admin/api-list/`);
    if (agrees[kind] && !path.startsWith('/admin')) assert.ok(rows.some(one => agrees[kind].includes(one.cls)), `${path}: kind ${kind}, class ${rows.map(one => one.cls)}`);
  }
});
