// Stores one stable release's summary on the site, by hand (.github/workflows/release-summary.yml): a text the owner approved, for a release whose mail already went out. No AI, no drafting, no mail.
// The site checks it against that release's own changes and keeps the AI's or an approved one over a grouping made by code; it never replaces one already approved or made by the AI.
import {pathToFileURL} from 'node:url';

const SITE = 'https://www.jobpilotto.top/changelog/data';

/** The error of a refused call: the status and the site's fixed word, never its own error text (the run logs are public). */
export async function siteError(answer) {
  const kind = (await answer.json().catch(() => null))?.error;
  return new Error(`the site answered ${answer.status}${/^[a-z_ ]{1,30}$/i.test(kind || '') ? ` (${kind})` : ''}`);
}

/** Sends one summary and nothing else. Throws with the site's reason when it was not stored. */
export async function putSummary({version, json, key, url = SITE, fetcher = fetch}) {
  if (!/^\d+\.\d+\.\d+$/.test(version || '')) throw new Error('summary_version is not a version');
  if (!key) throw new Error('SELFHEAL_PUBLISH_KEY is not set');
  let summary;
  try { summary = JSON.parse(json); } catch { throw new Error('summary_json is not JSON'); }
  const answer = await fetcher(url, {method: 'PUT', headers: {authorization: `Bearer ${key}`, 'content-type': 'application/json'}, body: JSON.stringify({summaries: {[version]: summary}}), signal: AbortSignal.timeout(30000)});
  if (!answer.ok) throw await siteError(answer);
  const done = (await answer.json()).summaries;
  if (!done?.stored?.includes(version)) throw new Error(`not stored: ${(done?.refused?.[version] || ['the site did not say why']).join('; ')}`);
  return version;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) putSummary({version: process.env.SUMMARY_VERSION, json: process.env.SUMMARY_JSON, key: process.env.SELFHEAL_PUBLISH_KEY, url: process.env.CHANGELOG_URL})
  .then(version => console.log(`stored the summary of ${version}`)).catch(error => { console.error(`::error::${error.message}`); process.exit(1); });
