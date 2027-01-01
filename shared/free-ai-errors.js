// The refusals of Free AI's routes, in the shape the app's SDK reads (shared/free-ai.js, shared/free-ai-web.js).
export const error = (status, message, type = 'api_error', more = {}) => Response.json({type: 'error', error: {type, message, ...more}}, {status});

/** A refusal that stays until tomorrow, next month or a switch: the SDK is told not to ask again (2 Jan 2027, jobadabra#5609: each was asked 3 times). */
export const usedUp = (...given) => { const response = error(...given); response.headers.set('x-should-retry', 'false'); return response; };
