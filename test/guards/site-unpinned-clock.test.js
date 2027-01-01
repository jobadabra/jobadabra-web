// A ratchet against site tests that read the real date: the public repo's tools/unpinned-clock.mjs, kept small here (1 Jan 2027: dates and clocks in tests broke both repos' CI).
// Guard: release — a test that depends on today's date goes red on a day nobody changed anything, and stops the site's deploys.
// It counts, per file under test/, the lines that read "now" as a calendar value; spans (`Date.now() - started`, a poll deadline) are not counted. No file is exempt for pinning somewhere:
// one pinned test (or a pinned setTimeout) says nothing about the file's other reads. A read that is pinned is marked on its line.
// Today's reads are the debt in unpinned-clock-allowed.txt (`<count><TAB><path>` per file) and may only shrink. Fix a new one: pin the clock
// (pass the date in, or `t.mock.timers.enable({apis: ['Date'], now})`) and say `// clock: relative <why>` on a line that still reads it. `CLOCK_WRITE=1 node --test <this file>` rewrites the list.
import assert from 'node:assert/strict';
import {existsSync, readdirSync, readFileSync, writeFileSync} from 'node:fs';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const ALLOWED = fileURLToPath(new URL('unpinned-clock-allowed.txt', import.meta.url));
const SELF = 'guards/site-unpinned-clock.test.js';
// CI's joined tree holds test/python and test/media elsewhere (tools/layout-map.txt), so the scan leaves them out in every tree.
const MOVED = /^(python|media)\//;
const READ = /\bDate\.now\(\)|\bnew Date\(\)/;
const DATED = /new Date\(.*Date\.now\(\)/;   // a date built from now, whatever is added or taken away, is a calendar value
const SPAN = [/(?:-|(?<!=)[<>]=?)\s*Date\.now\(\)/, /Date\.now\(\)\s*(?:-\s*[A-Za-z_]|(?<!=)[<>])/, /\b(?:start|began|begin|t0)\w*\s*=\s*(?:await\s+)?Date\.now\(\)/i,
  /\b(?:deadline|end|until|timeout|limit|stop)\w*\s*=.*Date\.now\(\)\s*\+\s*\d/i];

function countLines(text) {
  return text.split('\n').filter(line => !/clock: relative|^\s*(\/\/|\*|\/\*)/.test(line) && READ.test(line) && (DATED.test(line) || !SPAN.some(shape => shape.test(line)))).length;
}

const files = readdirSync(ROOT, {recursive: true}).map(file => file.replaceAll('\\', '/')).filter(file => /\.(m|c)?js$/.test(file) && !MOVED.test(file) && !file.includes('node_modules/') && file !== SELF);
const found = Object.fromEntries(files.sort().map(file => [file, countLines(readFileSync(ROOT + file, 'utf8'))]).filter(([, count]) => count));

test('no site test reads the real clock more often than its recorded debt, and paid debt leaves the list', () => {
  if (process.env.CLOCK_WRITE === '1') writeFileSync(ALLOWED, Object.entries(found).map(([file, count]) => `${count}\t${file}\n`).join(''));
  assert.ok(files.length > 100, 'positive control: the walk finds the tests');
  const allowed = Object.fromEntries(readFileSync(ALLOWED, 'utf8').split('\n').filter(Boolean).map(line => line.split('\t')).map(([count, file]) => [file, Number(count)]));
  const worse = Object.entries(found).filter(([file, count]) => count > (allowed[file] || 0)).map(([file, count]) => `${file}: ${count} (allowed ${allowed[file] || 0})`);
  assert.deepEqual(worse, [], 'a new unpinned clock read: pin the clock, or say `// clock: relative <why>` on the line');
  const paid = Object.keys(allowed).filter(file => (existsSync(ROOT + file) ? (found[file] || 0) < allowed[file] : true));
  assert.deepEqual(paid, [], 'fixed or gone: rerun with CLOCK_WRITE=1 so the list drops it (the debt only shrinks)');
});

test('what counts: a calendar read; not a span, a comment or a marked line', () => {
  assert.equal(countLines('const day = new Date().toISOString();'), 1);
  assert.equal(countLines('const yesterday = new Date(Date.now() - 86400000);'), 1);
  assert.equal(countLines('const waited = Date.now() - started;'), 0);
  assert.equal(countLines('const deadline = Date.now() + 5000;'), 0);
  assert.equal(countLines('// new Date() in a comment\nconst now = new Date();   // clock: relative one reading for both'), 0);
  assert.equal(countLines('const before = new Date(Date.now() - DAY_MS);'), 1);
  assert.equal(countLines('const old = new Date(Math.floor(Date.now() / 1000) * 1000 - DAY_MS);'), 1);
  assert.equal(countLines("t.mock.timers.enable({apis: ['setTimeout']});\nconst now = new Date();"), 1);
});
