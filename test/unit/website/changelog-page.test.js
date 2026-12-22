// The What's new page: channel tabs, the two newest versions as cards, compact rows for the rest; each shows its three top changes like the What's new mail and links to its own page.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';

const read = name => readFileSync(new URL(`../../../web/public/${name}`, import.meta.url), 'utf8');
const page = read('changelog.html'), script = read('changelog.js'), css = read('changelog.css');

test('the page loads its own script and styles, with the tab strip outside the list that is re-rendered', () => {
  assert.match(page, /href="changelog\.css"/);
  assert.match(page, /<script src="changelog\.js" defer>/);
  assert.match(page, /id="release-tabs"[^>]*role="tablist"/);
  assert.match(page, /id="release-list"/);
  assert.doesNotMatch(page, /<style>/, 'no one-off CSS in the page');
});

// Why (owner, 14 Dec 2026, on the What's new mail: "I very much like this extended version"): the mail's icon tiles return, for a version's three top changes only. The 24 Oct 2026 complaint
// ("long expanded releases, an emoji on almost every line") still holds: the rest of the changes are on the version's page, never in the list.
test('a version shows its three top changes with their icons, and a link to its page with every change', () => {
  assert.match(script, /TOP = 3/);
  assert.match(script, /'rel-tile', item\.emoji/);
  assert.match(script, /See all \$\{n\} changes →/);
  assert.match(script, /link\.href = `\/changelog\/\$\{entry\.version\}`/);
  assert.equal(script.match(/seeAll\(entry\)\)/g).length, 2, 'the cards and the older rows');
});

test('older versions are compact rows, more load on demand', () => {
  assert.match(script, /'release row'/);
  assert.match(script, /Load earlier releases/);
});

// Owner, 22 Dec 2026, on the 0.9.97 draft: "Yes, build it (Recommended)".
test('a version with a summary shows its highlights and topic names, never counts, as a card and as a row', () => {
  assert.match(script, /entry\.summary \? \[\] : \[make\(tag, 'counts'/);
  assert.match(script, /entry\.summary \? 'See everything new →'/);
  assert.equal(script.match(/\.\.\.about\(entry\), seeAll\(entry\)/g).length, 2);
});

test('text is set as text, never as HTML', () => {
  assert.doesNotMatch(script, /innerHTML|insertAdjacentHTML/);
});

test('the phone layout wraps the date and the counts under the version', () => {
  assert.match(css, /@media \(max-width: 640px\)[\s\S]*\.rel-head time \{[^}]*flex-basis: 100%[\s\S]*\.row \.counts \{ flex-basis: 100%/);
});
