// One line of the endpoint list (/admin/operations/endpoints). This folder says what each endpoint does, who calls it, what goes in and comes out, and the switch.
// Never here: how an endpoint is protected, its limits, what an unknown caller gets, or an internal host (this repo is public; tools/api-protection.mjs reads the first two from the code at deploy time).
// Guard: test/unit/admin/api-list.test.js (every route of the Worker has a row, and no row names a route that is gone).

/** Who an endpoint is meant for: exactly one per row. */
export const CLASSES = {public: 'Public on purpose', app: 'The app and its cloud runs', phone: 'iPhone app', webhook: 'Provider webhook', ci: 'Our CI', owner: 'Owner'};
export const CALLERS = {desktop: 'Desktop app', engine: 'Search engine', cloud: 'Our cloud runs', iphone: 'iPhone app', phoneweb: 'Phone browser', extension: 'Browser extension', website: 'Website', email: 'Link in an e-mail', provider: 'Provider', ci: 'CI', owner: 'Owner'};

/** row('GET PUT', '/api/x', 'app', 'desktop engine', 'what it does', {in, out, on, file, fn, shape})
 *  `what it does` for an address with several methods: [the sentence for the address, {METHOD: the sentence for that method}].
 *  `shape` = what each method takes and answers, {METHOD: {in, out}} in the words of shared/shape.js; a row without it is not described yet. */
export const row = (methods, path, cls, who, does, {in: takes = 'nothing', out = 'unknown', on = '', file, fn, shape} = {}) => {
  const [sentence, each] = Array.isArray(does) ? does : [does];
  return {methods: methods.split(' '), path, cls, who: who.split(' '), does: sentence, each, takes, out, on, file, fn, shape};
};
