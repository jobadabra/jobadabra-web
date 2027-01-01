// Guard: privacy — an uploaded day of AI code review counts keeps only numbers and links to our own pull requests; without it a note's text (it can name a weakness in our code) or any other string could be stored and shown.
import test from 'node:test';
import assert from 'node:assert/strict';
import {cards, readPr} from '../../../jobs/review-compare.mjs';
import {cleanReviews, sumDays} from '../../../admin/review-counts.js';

const SECRET = 'SECRET-NOTE-TEXT';
const note = (login, body, extra = {}) => ({isOutdated: false, path: 'a.js', line: 10, originalLine: 10, comments: {nodes: [
  {author: {login}, createdAt: '2027-01-01T10:05:00Z', url: 'https://github.com/jobadabra/jobadabra/pull/7#discussion_r1', originalCommit: {oid: 'a'.repeat(40)}, body},
  {author: {login: 'GarryOne'}, createdAt: '2027-01-01T11:00:00Z', body: 'Fixed in abcdef1: done'}]}, ...extra});
const PR = {number: 7, createdAt: '2027-01-01T09:00:00Z',
  commits: {nodes: [{commit: {oid: 'a'.repeat(40), first: {nodes: [{createdAt: '2027-01-01T10:00:00Z'}]}, gitar: {nodes: [{checkRuns: {nodes: [{completedAt: '2027-01-01T10:02:00Z', conclusion: 'SUCCESS'}]}}]}}}]},
  reviews: {nodes: [{author: {login: 'jobadabra-review'}, submittedAt: '2027-01-01T10:04:00Z', commit: {oid: 'a'.repeat(40)}, body: SECRET}]},
  comments: {nodes: []},
  reviewThreads: {nodes: [note('gitar-bot', `<details><summary>⚠️ <b>Bug:</b> ${SECRET} loses saved rows</summary>`), note('jobadabra-review', `🟠 **medium**: ${SECRET} loses saved rows`)]}};

test('a counted day holds no text of a note, and what the site stores holds none either', () => {
  const [day] = cards([readPr('jobadabra/jobadabra', PR)]);
  assert.ok(!JSON.stringify(day).includes(SECRET));
  const kept = cleanReviews({...day, extra: SECRET, best: {gitar: [SECRET, 'https://evil.example/pull/1', 'https://github.com/jobadabra/jobadabra/pull/7']}});
  assert.ok(!JSON.stringify(kept).includes(SECRET));
  assert.deepEqual(kept.best.gitar, ['https://github.com/jobadabra/jobadabra/pull/7']);
});

test('the second tool to say a real bug gets the catch, not noise', () => {
  const [day] = cards([readPr('jobadabra/jobadabra', PR)]);
  const sum = sumDays([{day: day.day, ...cleanReviews(day)}]).everything;
  assert.equal(sum.real, 1);
  assert.equal(sum.tools.gitar.groups.bug + sum.tools.claude.groups.bug, 1);
  assert.equal(sum.tools.gitar.groups.also + sum.tools.claude.groups.also, 1);
  assert.equal(sum.tools.gitar.groups.noise + sum.tools.claude.groups.noise, 0);
});
