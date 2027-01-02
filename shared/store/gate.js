// Which accounts the server store is for. One place: every route that opens it, and every guard that protects what is in it, asks here.
// STORE: "off", "owner" (STORE_OWNER_ACCOUNT alone) or "list" (the owner, and the account ids in STORE_ACCOUNTS: a secret, ids split by commas or spaces; who is on it is the owner's word).
// Why (2 Jan 2027): each route compared with the owner's id itself, so no second account could move without changing them all.
// Invariants: opening follows the switch. Protecting does not: a listed account may hold its only copy on our servers, so `holdsStore` says yes whatever STORE is; take an account
// off STORE_ACCOUNTS only once its data has left. Guard: test/unit/api/store-gate.test.js (also: no other file compares with the owner's id).
const listed = env => String(env.STORE_ACCOUNTS || '').split(/[\s,]+/).filter(Boolean);

/** The switch is on, for someone. */
export const storeOpen = env => env.STORE === 'owner' || env.STORE === 'list';

/** May this account's data be here, or be protected here: the owner, or anyone listed. */
export const holdsStore = (env, account) => !!account && (account === env.STORE_OWNER_ACCOUNT || listed(env).includes(account));

/** Is the store open to this account now. */
export const mayUseStore = (env, account) => !!account && storeOpen(env) && (account === env.STORE_OWNER_ACCOUNT || (env.STORE === 'list' && listed(env).includes(account)));

/** Whether any account at all could hold something, before a database is asked who this is. */
export const anyStoreHolder = env => !!env.STORE_OWNER_ACCOUNT || listed(env).length > 0;
