// Guard: safety — the Instagram stories' list and the files people will see (website/public/stories/) belong together: every episode has its file, no file is left over, and each is what Instagram takes.
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {test} from 'node:test';
import {frameHtml, HEIGHT, hole, SAFE_BOTTOM, SAFE_TOP, WIDTH} from '../../../ops/stories/frame.mjs';
import {headline, mediaPath, posterPath, SERIES} from '../../../shared/story-episodes.js';

const folder = new URL('../../../web/public/stories/', import.meta.url);

test('every episode has its file and its still, and no other file is in the folder', () => {
  assert.ok(SERIES.length >= 7, 'positive control: the list is read');
  assert.deepEqual(readdirSync(folder).sort(), [...new Set(SERIES.flatMap(episode => [mediaPath(episode), posterPath(episode)]))].map(path => path.replace('/stories/', '')).sort());
});

test('a video is an MP4 whose index comes first (it plays before it is loaded), a picture a JPEG, both under 8 MB', () => {
  for (const episode of SERIES) {
    const bytes = readFileSync(new URL(mediaPath(episode).replace('/stories/', ''), folder));
    assert.ok(bytes.length < 8 * 1024 * 1024, `${episode.file}: ${bytes.length} bytes`);
    if (episode.video) { assert.equal(bytes.toString('latin1', 4, 8), 'ftyp', episode.file); assert.ok(bytes.indexOf('moov') > 0 && bytes.indexOf('moov') < bytes.indexOf('mdat'), `${episode.file}: the index is at the end`); }
    const still = readFileSync(new URL(posterPath(episode).replace('/stories/', ''), folder));
    assert.deepEqual([still[0], still[1]], [0xff, 0xd8], episode.file);
  }
});

test('episodes are told apart by their slug, count within their batch and say something', () => {
  assert.equal(new Set(SERIES.map(episode => episode.slug)).size, SERIES.length);
  SERIES.forEach((episode, at) => {
    assert.match(episode.slug, /^[a-z][a-z-]{1,30}$/);
    assert.ok(episode.file.startsWith(String(at + 1).padStart(2, '0')), 'the file number is the place in the whole list');
    assert.ok(episode.number >= 1 && episode.number <= episode.of);
    assert.ok(episode.tag && episode.sub && headline(episode) && !headline(episode).includes('*'));
    assert.ok(Boolean(episode.cuts) !== Boolean(episode.cards), 'a clip or a still, never both');
  });
});

test('the page keeps its words and its window where Instagram draws nothing, and escapes what it shows', () => {
  for (const episode of SERIES.filter(one => one.video)) { const box = hole(episode); assert.ok(box.y > SAFE_TOP && box.y + box.h <= SAFE_BOTTOM && box.x >= 0 && box.x + box.w <= WIDTH, episode.slug); }
  const html = frameHtml({...SERIES[0], head: '<b>x</b> *y*'}, {number: 1, of: 7, logo: 'a"b'});
  assert.ok(html.includes('&lt;b&gt;x&lt;/b&gt; <em>y</em>') && html.includes('a&quot;b') && html.includes(`height:${HEIGHT}px`) && html.includes('1 / 7'));
});
