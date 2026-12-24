// The invited people: a few installs, named in the Worker secret READY_INVITED, for whom scheduled runs on our servers (fill, and send by Apply for me) are open before READY_CLOUD, READY_AUTO and READY_UNNAMED open them for everyone.
// Why (24 Dec 2026, coordinator 27, opening Apply for me in steps): between "the owner's install only" and "everyone" there was no step: the test list (shared/ready-test.js) reaches only our own practice form.
// Invariants: being invited opens the switch and nothing else: the stored yes, Pro with credit, the limits, the one attempt per job and the stop switch are asked as of anyone; an empty, unreadable or too long list names nobody;
//   while anyone is invited, /privacy and /faq say what is sent (shared/cloud-words.js). Guard: test/unit/api/ready/ready-invited.test.js.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;   // the app's install id
export const MAX_INVITED = 10;

/** Pure: the invited installs of a comma-separated list. One bad entry closes the whole list: a typing mistake must never open more than was meant. */
export function invitedInstalls(value) {
  if (typeof value !== 'string' || !value.trim()) return [];
  const names = value.split(',').map(name => name.trim());
  return names.length <= MAX_INVITED && names.every(name => UUID.test(name)) ? names : [];
}

/** Is this install invited? Unknown is no. */
export const invited = (env, install) => typeof install === 'string' && invitedInstalls(env.READY_INVITED).includes(install);
/** Is anyone invited? */
export const anyInvited = env => invitedInstalls(env.READY_INVITED).length > 0;
