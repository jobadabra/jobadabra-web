// What an e-mailed code alone may get back from the account's store (spec "Trusted computers"): read only, and never the private form answers, the sending rules, events (Gmail results cannot yet be told from the others) or the losing copies of a sync conflict. It makes no key, trusts no computer and writes nothing.
// Reached only through api/store-restore.js, on a sign-in's permit. Guard: test/unit/api/store-file.test.js, test/unit/api/store-restore.test.js.
const withheld = one => one.table === 'conflicts' || one.table === 'lists' || one.table === 'events' || (one.table === 'texts' && one.id === 'sensitive') || (one.table === 'settings' && one.id === 'sending');

/** A page of the store as a restore may see it. -> {changes, rev, more}; ask again from `rev` while `more`. */
export async function restorable(store, since, limit) {
  const page = await store.changes(since, limit);
  // A file's record names its sealed object, which is ours to know only.
  const shown = one => (one.table === 'files' && one.data ? {...one, data: {...one.data, blob: undefined}} : one);
  return {...page, changes: page.changes.filter(one => !withheld(one)).map(shown)};
}
