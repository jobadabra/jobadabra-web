// The story picture's page (shared/story-image.js): the mail's own top three, escaped, long words cut whole, nothing for an empty release.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {highlightsOf} from '../../../shared/mail-release.js';
import {fit, storyHtml} from '../../../shared/story-image.js';

const sections = [['0.9.1', 'features', 'First'], ['0.9.1', 'features', 'Second'], ['0.9.1', 'fixes', 'A fix'], ['0.9.2', 'improvements', 'Third <b>'], ['0.9.2', 'features', 'Fourth']]
  .map(([version, kind, title]) => ({version, kind, title, text: `About ${title}.`, emoji: '📧'}));

test('the story shows the same three changes as the mail, in its order, and the version', () => {
  const html = storyHtml({version: '0.9.2', sections});
  const shown = [...html.matchAll(/<h2>(.*?)<\/h2>/g)].map(match => match[1].replace('&lt;', '<').replace('&gt;', '>'));
  assert.deepEqual(shown, highlightsOf(sections).map(section => section.title));
  assert.equal(shown.length, 3);
  assert.equal([...html.matchAll(/<b(?: class="dot")?>(.)<\/b>/g)].map(match => match[1]).join(''), '0.9.2');
  assert.ok(html.includes('Third &lt;b&gt;') || !shown.includes('Third <b>'), 'a change\'s words are text, never markup');
});

test('the owner\'s own picks for the mail are the story\'s too', () => {
  assert.deepEqual([...storyHtml({version: '0.9.2', sections, highlights: ['features|Second']}).matchAll(/<h2>(.*?)<\/h2>/g)].map(match => match[1]), ['Second']);
});

test('a long text ends at a whole word; a release with nothing to show has no story', () => {
  assert.equal(fit('Find jobs, faster than ever before', 14), 'Find jobs…');
  assert.equal(fit('Short *words*.', 40), 'Short words.');
  assert.equal(storyHtml({version: '0.9.2', sections: []}), '');
  assert.equal(storyHtml({version: '0.9.2', sections: [sections[2]]}), '', 'fixes alone are not a story');
});
