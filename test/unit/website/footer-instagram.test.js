// Guard: release — every public page with a footer links to our Instagram account, with a name a screen reader can say (owner, 15 Dec 2026: "Let's add/link the instagram page on the website").
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {test} from 'node:test';

const folder = new URL('../../../web/public/', import.meta.url);

test('every page with a footer links to Instagram once, named for a screen reader', () => {
  const pages = readdirSync(folder).filter(file => file.endsWith('.html')).map(file => [file, readFileSync(new URL(file, folder), 'utf8').split('<footer')[1]]).filter(([, footer]) => footer);
  assert.ok(pages.length >= 18, 'positive control: the pages are read');
  for (const [file, footer] of pages) {
    const links = footer.match(/<a [^>]*instagram\.com[^>]*>/g) || [];
    assert.equal(links.length, 1, file);
    assert.ok(links[0].includes('href="https://www.instagram.com/jobadabra.top/"') && links[0].includes('aria-label="Jobadabra on Instagram"'), file);
  }
});
