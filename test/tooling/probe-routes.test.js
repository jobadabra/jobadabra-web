// Guard: release — without it a staging deploy is red for a feature switched off there on purpose, or green while a route is really down (tools/probe-routes.mjs).
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const TOOL = fileURLToPath(new URL('../../tools/probe-routes.mjs', import.meta.url));
const OFF = [503, {ok: false, notSetUp: true}];

// A host that answers every path with `answer`. -> its address; closed when the test ends.
async function host(t, [status, body]) {
  const server = http.createServer((_, res) => { res.writeHead(status, {'content-type': 'application/json'}); res.end(JSON.stringify(body)); });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

async function probe(t, staging, production) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-')), list = path.join(dir, 'routes.json');
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  fs.writeFileSync(list, JSON.stringify({routes: [{path: '/api/gmail/link', kind: 'app'}]}));
  const [a, b] = [await host(t, staging), await host(t, production)];
  return new Promise(done => execFile(process.execPath, [TOOL, a, b, list], (error, stdout) => done({code: error?.code || 0, stdout})));
}

test('a route that says it is not set up here is listed and the probe stays green', async t => {
  const {code, stdout} = await probe(t, OFF, [400, {ok: false}]);
  assert.equal(code, 0, stdout);
  assert.match(stdout, /\/api\/gmail\/link.*503 \| 400 \| not set up here/);
});

test('a plain 503, a 500 and a feature missing on production too stay red', async t => {
  assert.equal((await probe(t, [503, {ok: false, error: 'not configured'}], [400, {}])).code, 1, 'a 503 that does not say it is on purpose');
  assert.equal((await probe(t, [500, {notSetUp: true}], [400, {}])).code, 1, 'a 500 is never on purpose');
  assert.equal((await probe(t, OFF, OFF)).code, 1, 'production has to be set up');
});
