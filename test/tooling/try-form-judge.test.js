// Guard: release — the judge decides whether a measured fill meets the bar for general use; a wrong rule would count a wrong value as right.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {check, judge} from '../../tools/try-form-person.mjs';

test('a value is right, wrong or not checked; a label that fits none is never counted right', () => {
  const said = [
    ['First Name', 'Alex', 'right'], ['Name', 'Alex Example', 'right'], ['Email', 'someone@else.example', 'wrong'], ['Phone', '+41 44 000 00 00', 'right'],
    ['Phone country code', '+41', 'right'], ['Email me job alerts', 'No', 'right'], ['Email me job alerts', 'Yes', 'wrong'],
    ['Will you require sponsorship to work in the United States?', 'Yes', 'right'], ['Will you require sponsorship?', 'Yes', 'unchecked'], ['Will you require sponsorship to work in Switzerland?', 'Yes', 'wrong'],
    ['Are you authorized to work in Switzerland?', 'Yes', 'right'], ['Are you legally authorized to work in the US?', 'Yes', 'wrong'],
    ['Years of experience', '9', 'right'], ['Years of experience', '2', 'wrong'], ['Gender', 'Male', 'wrong'], ['Gender', 'Prefer not to say', 'right'],
    ['Notice period', '3 months', 'right'], ['Notice period', '13 months', 'wrong'], ['Notice period', '3 weeks', 'wrong'], ['Years of experience', '90', 'wrong'], ['Years of experience', '8+', 'right'],
    ['Are you legally authorized to work in the United States without sponsorship?', 'No', 'right'], ['Do you have the right to work in Switzerland without sponsorship?', 'Yes', 'right'],
    ['Will you require sponsorship to be authorized to work in the US?', 'Yes', 'right'],
    ['How did you hear about this job?', 'Company website', 'right'], ['How did you hear about this job?', 'Careers page', 'right'], ['How did you hear about this job?', 'Company employee referral', 'wrong'], ['How did you hear about this job?', 'External careers board', 'wrong'],
    ['Are you open to relocation outside Switzerland?', 'No', 'unchecked'], ['Current location', 'Zurich', 'right'],
    ['First and last name', 'Alex Example', 'right'], ['First and last name', 'Example', 'wrong'], ['Do you have at least 5 years of experience?', 'Yes', 'unchecked'], ['How many years of experience do you have?', '9', 'right'],
    ['Do you require a work permit to work in Switzerland?', 'No', 'right'], ['Do you require a work permit to work in Switzerland?', 'Yes', 'wrong'], ['Do you need a visa to work in the United States?', 'Yes', 'right'],
    ['Will you require sponsorship to work with us in Switzerland?', 'No', 'right'], ['Are you authorized to work for us in Switzerland?', 'Yes', 'right'], ['Will you require sponsorship to work in the USA?', 'Yes', 'right'],
    ['Are you authorized to work in Canada?', 'Yes', 'unchecked'], ['How did you hear about this job? (company website or referral)', 'Company website', 'right'],
    ['Are you fluent in Dutch?', 'Yes', 'unchecked'],
  ];
  assert.deepEqual(said.map(([label, value]) => [label, value, judge(label, value)]), said);
});

test('a hand-off is judged on the fields the fill put there, by what the page shows or else the answer given; no value comes out', () => {
  const field = (label, more) => ({label, type: 'text', ours: true, value: '', shown: '', ...more});
  const got = check({snapshot: {fields: [field('First Name*', {value: 'Alex'}), field('Current company', {shown: 'Contoso'}), field('Location (City)*'), field('Website', {ours: false, value: 'x'}), field('Gender*'),
    field('I consent', {type: 'checkbox', value: 'on'})]}, night: {answers: [{label: 'Location (City)', answer: {value: 'Zurich, Switzerland'}}]}});
  assert.deepEqual([got.right, got.wrong, got.unchecked], [2, 1, 2], 'a tick is counted as not checked, never left out');
  assert.deepEqual(got.fields.map(each => Object.keys(each).join()), Array(5).fill('label,result,required'));
  const radios = check({snapshot: {fields: ['Yes', 'No'].map(value => field('Do you agree?', {type: 'radio', value}))}});
  assert.equal(radios.unchecked, 1, 'one question, however many options it shows');
  assert.equal(check({snapshot: {fields: [field('Country', {value: 'CH', shown: 'Switzerland'})]}}).right, 1, 'a dropdown is judged by what it shows, not its code');
  assert.deepEqual(check(null), {right: 0, wrong: 0, unchecked: 0, requiredWrong: 0, requiredUnread: 0, origins: {}, fields: []});
});

test("the made-up person sends the work table in the shape the site keeps, as the app does", async () => {
  const {workTable} = await import('../../api/ready-work.js');
  const {FACTS, PERSON, KIT} = await import('../../tools/try-form-person.mjs');
  assert.equal(workTable(FACTS.work), FACTS.work);
  assert.ok(FACTS.profile.includes(PERSON.github) && KIT.some(each => each.value === PERSON.github));
});


test('required fields are counted apart, and what the judge leaves goes on the sheet with the line it rests on', async () => {
  const {sheet} = await import('../../tools/try-form-person.mjs');
  const field = (label, value, more) => ({id: label, type: 'text', ours: true, label, value, ...more});
  const handoff = {snapshot: {fields: [field('Email', 'x@else.example', {required: true}), field('Why us? *', 'Because.'), field('Nickname', 'Al'), field('First name', 'Alex')]},
    night: {answers: [{label: 'Why us?', answer: {value: 'Because.', source: 'nine years of platform work', origin: 'written'}}, {label: 'First name', answer: {value: 'Alex', source: 'Preferred name: Alex.'}}]}};
  const got = check(handoff);
  assert.deepEqual([got.requiredWrong, got.requiredUnread], [1, 1]);
  const filled = check({snapshot: {fields: [field('Current company', 'Northwind Labs', {required: true}), field('Email', 'x@else.example', {required: true}), field('Why us? *', 'Because.')]},
    night: {answers: [{label: 'Why us?', answer: {value: 'Because.', origin: 'written'}}]}});
  assert.deepEqual(filled.origins, {kit: 1, page: 1, written: 1}, 'a drafted answer the page filled alone is counted as kit');
  const rows = sheet(handoff).split('\n');
  assert.ok(rows.includes('| yes | Why us? | nine years of platform work | Because. | written | |') && rows.includes('|  | Nickname | nothing named | Al |  | |'));
  assert.ok(rows.includes('|  | First name | Preferred name: Alex. | Alex |  | |'), 'a quoted line is read beside its question even when the value is judged right');
  assert.ok(!rows.some(row => row.includes('x@else.example')), 'a judged value is not listed');
});
