// One rule for every phone list (Jobs, Applying, Focus and its board): an application's company is the one its job's match names. The computer's own lists take it from the match
// (jobadabra src/notion/client.py notion_jobs), whatever the match's status. Why (2 Jan 2027, seen on a moved account's iPhone): the computer said "Perplexity", the server "perplexity".
// Nothing is written. Guard: test/unit/api/store-phone.test.js.
const BATCH = 50;

/** -> the same applications, each with its match's company where it has one. `rows`: [{hash, company}] to name; `set(row, company)` gives the renamed one. Only these rows' matches are read. */
export async function asMatched(store, rows, set) {
  const hashes = rows.map(row => row.hash).filter(Boolean), named = new Map();
  for (let at = 0; at < hashes.length; at += BATCH) {
    const some = hashes.slice(at, at + BATCH);
    for (const row of store.rows(`SELECT * FROM matches WHERE deleted = 0 AND url_hash IN (${some.map(() => '?').join()}) ORDER BY rowid`, ...some)) {
      const {company} = await store.unseal('matches', row);
      if (company && !named.has(row.url_hash)) named.set(row.url_hash, company);
    }
  }
  return rows.map(row => (named.has(row.hash) ? set(row, named.get(row.hash)) : row));
}
