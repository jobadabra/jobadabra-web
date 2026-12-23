// Takes one wrong line out of a stored beta's What's new text, by hand (.github/workflows/release-summary.yml, action remove-line). It sends the version and the line's exact title, nothing else: no new words, no AI, no mail.
// The site keeps the old text and refuses anything but one exact match (admin/changelog-remove.js). Guard: test/unit/admin/changelog/changelog-remove.test.js.
import {pathToFileURL} from 'node:url';
import {siteError} from './release-summary-put.mjs';

const SITE = 'https://www.jobpilotto.top/changelog/data';

/** -> {version, left: the number of lines that stay}. Throws with the site's fixed word when nothing was removed. */
export async function removeLine({version, line, key, url = SITE, fetcher = fetch}) {
  if (!/^\d+\.\d+\.\d+$/.test(version || '')) throw new Error('summary_version is not a version');
  if (!line) throw new Error('remove_line is empty');
  if (!key) throw new Error('SELFHEAL_PUBLISH_KEY is not set');
  const answer = await fetcher(url, {method: 'DELETE', headers: {authorization: `Bearer ${key}`, 'content-type': 'application/json'}, body: JSON.stringify({version, line}), signal: AbortSignal.timeout(30000)});
  if (!answer.ok) throw await siteError(answer);
  return answer.json();
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) removeLine({version: process.env.SUMMARY_VERSION, line: process.env.REMOVE_LINE, key: process.env.SELFHEAL_PUBLISH_KEY, url: process.env.CHANGELOG_URL})
  .then(done => console.log(`removed one line from ${done.version}; ${done.left} lines stay`)).catch(error => { console.error(`::error::${error.message}`); process.exit(1); });
