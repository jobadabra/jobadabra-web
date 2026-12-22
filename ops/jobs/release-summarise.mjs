// Groups each stable release's changes by topic with the AI before the site mails it (owner, 22 Dec 2026: "Do the grouping by yourself. Automatically.").
// The site says which notes (POST /changelog/data), this asks the AI through the broker (the subscriptions already paid for), the site checks the answer again. No answer: the site groups by code.
import {ask} from '../admin/build-digest.js';
import {SUMMARY_PROMPT, promptOf, summaryFrom} from '../shared/release-summary.js';

const ATTEMPTS = 2;

/** windows: {version: {since, sections}} -> {summaries: {version: summary}, calls}. A refused or failed answer is asked once more, then left to the site. */
export async function summarise(windows, {broker, spend = {total: 0, cap: Infinity}, log = console.log}) {
  const summaries = {};
  let calls = 0;
  for (const [version, {since, sections}] of Object.entries(windows || {})) {
    for (let attempt = 0; attempt < ATTEMPTS && spend.total < spend.cap; attempt++) {
      spend.total += 1; calls += 1;
      try {
        const {text, stopReason, usage, engine, model} = await ask({system: SUMMARY_PROMPT, user: promptOf(sections)}, {broker, maxTokens: 6000});
        const made = stopReason === 'max_tokens' ? {error: 'cut off'} : summaryFrom(text, sections, since);
        log(`summary ${version}: ${sections.length} changes, ${usage.input_tokens ?? '?'} tokens in, ${usage.output_tokens ?? '?'} out, ${engine || 'broker'} ${model || ''}${made.error ? `: refused (${made.error})` : ''}`);
        if (made.summary) { summaries[version] = made.summary; break; }
      } catch (error) { log(`::warning::summary ${version}: ${error.message}`); }
    }
  }
  return {summaries, calls};
}
