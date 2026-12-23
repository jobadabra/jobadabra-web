// The counts per application form, in the words the owner approved (23 Dec 2026: "Yes, build it with this text"). Guard: privacy — the app sends exactly what this says; a new field needs a new yes and a new sentence.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';

const page = readFileSync(new URL('../../../web/public/privacy.html', import.meta.url), 'utf8');
const text = page.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ');
const APPROVED = "For each application form Jobadabra fills for you we also receive counts and fixed words only: how you applied (Standard, Background or Full automation), whether it needed a step from you, what went wrong on our side (for example a check that was not really there, or an answer the form did not take), how many questions we filled, how many of those answers you corrected and how many we held for you, where the answers came from (your saved details, your application kit, the AI or a setting) and why one was held. To see whether Jobadabra is learning your answers, we also receive, for the questions about you, how many your Profile answered and how many needed you and why (we did not know the answer, we proposed one for you to confirm, or our click failed), how many you were asked again or asked although Jobadabra already had the answer, how many answers it learned, widened, matched to one it already had or merged, and how many questions it added; and, at most once a day, how many answers it holds about you (confirmed, new, a guess, or two that disagree) and how many questions are still open. All of these come with the app version and your install number, and those about a form with a random number for that job, so that one filled twice counts once; never a question, an answer, anything in your Profile, your CV or letter, the employer, the job, the page's address, your name or your email.";

test('the technical reports section says the counts per application form, word for word', () => {
  const section = text.slice(text.indexOf('Technical reports from the app'), text.indexOf('Crash reports and usage steps'));
  assert.ok(section.includes(APPROVED));
});
