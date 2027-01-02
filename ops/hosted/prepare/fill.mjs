// One fill run of the runner: fills a prepared job's real form once, looks at it, and gives back a picture and the list of fields (off; nothing starts it). It never sends the form.
// Invariants: it holds only the run's token; every AI call is the site's ('ai'), so a yes taken back or a limit stops it; nothing of the person's is logged. The filler itself is the night's
// (public repo desktop/ready-fill/review.mjs). Guard: test/unit/api/fill-job.test.js.

/** The night's filler asks the site for its AI: here that is the run's own 'ai' action, and nothing else is reachable. */
export function relay(send, refused = () => {}) {
  return async (url, options = {}) => {
    const reply = (status, data) => ({ok: status === 200, status, json: async () => data});
    if (!String(url).endsWith('/api/ready/ai')) return reply(404, {});
    const got = await send({action: 'ai', step: 'ready-night', params: JSON.parse(options.body)});
    if (!got.ok) refused(got.error);
    return got.ok ? reply(200, got.message) : reply(got.error === 'daily limit' ? 402 : 502, {});
  };
}

/** `send(body)`: one request to /api/store/prepare with the run's token. `review`: fillForReview; `launch`: what it opens the browser with. -> {ok, state} | {ok: false, error}. */
export async function runFill(send, {review, ...launch}) {
  const read = await send({action: 'read'});
  if (!read.ok) { await send({action: 'end'}); return {ok: false, error: read.error}; }
  let refused = false;
  const out = await review({...launch, batch: read.batch, site: 'https://relay.invalid', token: 'relay', fetchImpl: relay(send, () => { refused = true; })});
  // A form the AI could not finish answering never reads as filled: its gaps are not the form's.
  const state = out.state === 'stopped' ? 'failed' : refused && out.state === 'filled' ? 'no-answers' : out.state;
  const kept = await send({action: 'keep', fill: {state, fields: out.fields, picture: out.picture}});
  if (!kept.ok) await send({action: 'end'});
  return kept.ok ? {ok: true, state} : {ok: false, error: kept.error};
}
