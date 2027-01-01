// Guard: privacy — a yes is to one version of the words. The app shows them and the site takes the yes: on different versions the site is closed to the app, and nobody is ever asked.
// The app's number is read from the public tree this repo is laid over (private reads public), not imported: its module needs the app around it.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {VERSIONS} from '../../../../shared/store/consent.js';

test('the app shows the words of the version the site takes a yes to', () => {
  if (!VERSIONS.store) return;   // 0: nobody is asked
  const app = /export const WORDS_VERSION = (\d+);/.exec(readFileSync(new URL('../../../../desktop/lib/store-consent.js', import.meta.url), 'utf8'))?.[1];
  assert.equal(Number(app), VERSIONS.store, 'desktop/lib/store-consent.js WORDS_VERSION in the public repo and shared/store/consent.js VERSIONS.store differ: merge the app\'s words first');
});
