// One application's page for the phone: a Focus row's "Open job" (api/store-phone.js GET /api/store/job), for an application that Jobs and Applying need not hold.
// Invariants: the same fields as a Jobs row, picked by name (jobItem), and the stage; no note, e-mail or answer. Nothing is written. Guard: test/unit/api/store-phone.test.js.
import {asMatched} from './company-names.js';
import {jobItem} from './phone-lists.js';
import {shownNames} from './shown-names.js';

const filled = data => Object.fromEntries(Object.entries(data).filter(([, value]) => value !== '' && value !== null));

/** -> the job, or null when there is no such application. */
export async function phoneJob(store, id, db = null) {
  const row = store.rows('SELECT * FROM applications WHERE id = ? AND deleted = 0', id)[0];
  if (!row) return null;
  const application = await store.unseal('applications', row);
  const found = row.url_hash ? store.rows('SELECT * FROM matches WHERE url_hash = ? AND deleted = 0 ORDER BY rowid LIMIT 1', row.url_hash)[0] : null;
  const [data] = await asMatched(store, [{hash: row.url_hash, ...(found ? await store.unseal('matches', found) : {}), ...filled(application)}], (one, company) => ({...one, company}));
  const url = String(data.url || ''), mail = /^https:\/\/mail\.google\.com\//.test(url);   // a recruiter's lead is stored under its e-mail, which is no posting
  const shown = await shownNames(db, [{company: data.company, url}], {seen: {}, cache: {}, now: Date.now()});
  const job = jobItem(mail ? '' : url, data, false);
  return {id: String(row.id), ...job, company: shown(job.company, url), stage: String(application.stage || '')};
}
