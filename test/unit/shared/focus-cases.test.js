// What Focus shows for a set of made-up records: the one list the Mac and the site both read (jobadabra desktop/test/fixtures/phone-focus-cases.json), so a moved account's phone says what the Mac did.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {focusLists} from '../../../shared/focus-lists.js';

const data = JSON.parse(readFileSync(new URL('../../../desktop/test/fixtures/phone-focus-cases.json', import.meta.url), 'utf8'));
const now = Date.parse(data.now), at = hours => new Date(now + hours * 3600_000).toISOString();

for (const one of data.cases) {
  test(one.name, () => {
    const lists = focusLists({
      applications: one.applications.map(row => ({...row, next_interview: 'nextInterviewInHours' in row ? at(row.nextInterviewInHours) : ''})),
      events: one.events.map((event, n) => ({id: String(n), app_id: event.app, kind: event.kind, at: at(-event.hoursAgo), asks_to_book: !!event.asksToBook, note: '', source_id: `m${n}`, source: 'Gmail'})),
      interviews: one.interviews.map((interview, n) => ({id: String(n), app_id: interview.app, at: at(-interview.hoursAgo), overall: interview.overall || ''})),
    }, {now, timeZone: data.timeZone});
    const pairs = part => lists[part].items.map(item => [item.app, item.kind]);
    assert.deepEqual({move: pairs('yourMove'), waiting: lists.waiting.items.map(item => item.app), suggestions: pairs('suggestions')}, one.expect);
  });
}
