// The Swagger page shows the owner's endpoint list: it must send nothing, ask no other host for anything, run only the Swagger UI we pinned, and be nobody else's to open.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {POLICY, VERSION, view, viewerPage} from '../../../admin/api-viewer.js';
import {withNav} from '../../../admin/admin.js';

const page = viewerPage();
const PINNED = {'swagger-ui-bundle.js': 'b164c5a22535e40dae08c00271674a67e437ec195098c55fcedf8ffac7ac3c88', 'swagger-ui.css': '7eb9f5a125e4bc9b3f0b71869b66d1a3d7c501f972f53d44ef91c2ae6c5bda5e'};

test('our own copy of the pinned version, byte for byte, with its licence', () => {
  const folder = new URL(`../../../web/public/vendor/swagger-ui-${VERSION}/`, import.meta.url);
  for (const [name, hash] of Object.entries(PINNED)) assert.equal(createHash('sha256').update(readFileSync(new URL(name, folder))).digest('hex'), hash, name);
  assert.match(readFileSync(new URL('LICENSE', folder), 'utf8'), /Apache License/);
  assert.equal(VERSION, '5.36.0');
});

test('nothing on the page comes from another host, and the policy would stop it', () => {
  const whole = withNav(page, '/admin/operations/endpoints');
  assert.deepEqual([...whole.matchAll(/<(?:script|link|img|iframe)\b[^>]*?(?:src|href)="((?:https?:)?\/\/[^"]*)"/g)].map(([, url]) => url), []);
  const rules = Object.fromEntries(POLICY.split('; ').map(rule => { const [name, ...values] = rule.split(' '); return [name, values]; }));
  assert.deepEqual(rules['default-src'], ["'none'"]);
  for (const [name, values] of Object.entries(rules)) for (const value of values) assert.ok(["'none'", "'self'", "'unsafe-inline'", 'data:'].includes(value), `${name} ${value}`);
  assert.match(page, /validatorUrl: null/);
});

test('read only: no method can be tried, and no address bar setting changes that', () => {
  assert.match(page, /supportedSubmitMethods: \[\]/);
  assert.match(page, /queryConfigEnabled: false/);
});

test('only the owner opens it', async () => {
  const ask = headers => view(new Request('https://www.jobadabra.top/admin/operations/endpoints/swagger', {headers}), {STATS_KEY: 'k', STATS_API_KEY: 'key'});
  assert.equal((await ask({})).status, 404);
  const mine = await ask({authorization: 'Bearer key'});
  assert.equal(mine.status, 200);
  assert.equal(mine.headers.get('content-security-policy'), POLICY);
});
