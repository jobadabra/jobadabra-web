import assert from 'node:assert/strict';
import {test} from 'node:test';
import {focusLists} from '../../../shared/focus-lists.js';

const now = Date.parse('2027-01-04T10:00:00Z');

test('Suggestions holds the saved advice cards until they are answered', () => {
  const insights = [{id: 'i1', category: 'Skills', title: 'Name Kubernetes higher up', day: '2027-01-03', fields: {action: 'Move it to the first lines'}},
    {id: 'w1', category: 'Weekly report', title: 'A quiet week', day: '2027-01-03', fields: {action: 'Find more jobs'}},
    {id: 'a1', category: 'Suggestion', title: 'x', day: '2027-01-03', fields: {state: 'Not true', input_hash: 'rejection:r'}}];
  const applications = [{id: 'r', company: 'Quarry Labs', title: 'Engineer', stage: 'Rejected', rejection_lesson: 'They wanted Go. More.', updated_at: '2027-01-03T10:00:00Z'}];
  const {suggestions} = focusLists({insights, applications, events: []}, {now, target: 0});
  assert.deepEqual(suggestions.items.filter(one => one.due !== 'Learn from it').map(one => [one.app, one.due, one.detail]),
    [['row:i1', 'Insight', 'Skills · Move it to the first lines'], ['row:w1', 'Your week', 'Find more jobs']]);
});

test('the computer\'s own cards are shown as it wrote them, its button named as the computer\'s', () => {
  const suggestions = [{kind: 'tune', title: 'Tune your search', line: '3 good jobs were skipped', button: 'Tune', key: 'tune:1'}, {kind: 'insight', title: 'not from here', key: 'k'}];
  const {suggestions: shown} = focusLists({suggestions, events: [], applications: []}, {now, target: 0});
  assert.deepEqual(shown.items.map(one => [one.app, one.due, one.detail, one.buttons]), [['tune:1', 'Tune', '3 good jobs were skipped', [{does: 'mac', text: 'Tune'}]]]);
});
