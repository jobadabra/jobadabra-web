// Guard: privacy — the person is not asked for the store yes before the page says what the copy keeps (switch-on steps 5: website #911, then #906).
// Why (1 Jan 2027): only the merge order held it; with the words' version set and no such text on /privacy, people could be asked about a copy the page does not name.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {VERSIONS} from '../../../shared/store/consent.js';

const SAID = [
  'Your copy on our servers',
  'if you agree in the app, we keep a copy of your jobs and applications',
  'your answers to private form questions stay on your computer',
  'We delete the copy when you ask, or when you turn Always on off.',
  'We keep proof that you agreed, and a note that your account deleted its data',
];

test('the store yes can be asked for only when the privacy page describes the server copy', () => {
  if (!VERSIONS.store) return;   // 0: nobody is asked
  const page = readFileSync(new URL('../../../web/public/privacy.html', import.meta.url), 'utf8').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ');
  assert.deepEqual(SAID.filter(words => !page.includes(words)), [], `the store consent is version ${VERSIONS.store}, but /privacy does not yet say this: merge the privacy page (website #911) first`);
});

// Keeping everything on our servers is asked for only once the page says it (shared/store/consent.js); the owner approved these words (1 Jan 2027).
test('the page says what keeping your data on our servers keeps, in the approved words', () => {
  const page = readFileSync(new URL('../../../web/public/privacy.html', import.meta.url), 'utf8').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ');
  assert.ok(page.includes("If you keep your data on our servers, we store all of it, encrypted. This includes answers about your health or a criminal record, and your recorded calls with the other person's voice. Our servers can read it, to run Jobadabra for you. When you delete it, it stays in our recovery history for up to 30 days."));
});
