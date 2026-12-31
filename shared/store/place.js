// Where one account's database lives. Owner, 30 Dec 2026 (relayed by the Coordinator session): the data stays in the EU, permanently; an object or bucket made outside cannot be moved later.
// Invariant: this is the only code that reaches the ACCOUNT_STORE binding, and it asks for the EU every time; the buckets are pinned in their wrangler binding. Guard: test/guards/store-eu.test.js.
export const JURISDICTION = 'eu';

export const hasStore = env => !!env.ACCOUNT_STORE;

/** The account's Durable Object, in the EU. `account` comes from the sign-in proof, never from a request's own words. */
export function storeOf(env, account) {
  const eu = env.ACCOUNT_STORE.jurisdiction(JURISDICTION);
  return eu.get(eu.idFromName(account));
}
