// Hosted Always on, the Queue consumer's logic (the runner Worker workers/hosted-runner/worker.js is only glue around it): each message starts one container run and waits for it.
// A message is always acknowledged: the run token is single-use and the container posts its own result; a run that never posts is failed by the tick once its token expired (api/hosted-tick.js).
// When the container cannot say why (killed, not started, out of time), this Worker tells the site what it saw (tell(); shared/hosted.js keeps it), so a failed run always carries a reason.
// Guard: test/unit/shared/hosted/hosted-guards.test.js.
export const RUN_TIMEOUT_MS = 14 * 60 * 1000;
// Why (5 Nov 2026, hr 6/6 try 4; review): the look at the container's build must not hold a run: the library bounds a cold start at about 28 s, a wedged instance never answers. Look and run share ONE deadline
// (RUN_TIMEOUT_MS from the message), so a hung look can never push the invocation past the Queue consumer's wall time with the message unacknowledged.
const BUILD_LOOK_MS = 30 * 1000;

/** One line per run: which code the container runs (its GET / answers `build`, the engine's stamp, `started` and `busy`). -> {build, busy}, or null when the look failed (logged; it never stops the run).
 * Why (5 Nov 2026, hr 6/6 try 4, owner: "Build stamp, then 1 press"): the instance's image digest was the new one yet the 500 had the old body; nothing said which code answered. */
async function look(container, run, log) {
  try {
    const reply = await container.fetch(new Request('http://container/', {signal: AbortSignal.timeout(BUILD_LOOK_MS)}));
    if (!reply.ok) {   // the library answers a start failure as a plain 500 "Failed to start container: …", it does not throw
      log.error(`hosted run ${run}: could not read the container build: it answered ${reply.status} ${(await reply.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200)}`);
      return null;
    }
    const said = await reply.json();
    log.log(`hosted run ${run}: container build ${said.build ?? 'unknown (an old image: no stamp)'}, started ${said.started ?? 'unknown'}`);
    return {build: said.build ?? 'unknown', busy: said.busy === true};
  } catch (error) {
    log.error(`hosted run ${run}: could not read the container build: ${error.message}`);
    return null;
  }
}

/** -> '' when the container may be used: it runs `expected` (or nothing can be compared): a stale one is restarted once and looked at again. Else why not.
 * Why (5 Nov 2026, hr 6/6 try 6, owner: "Each run checks"): after the v5 rollout "completed", the run met try 5's process with old code; it had ignored
 * ten stop signals. Cloudflare's rollout reports progress; the stamp the deploy built, met here by every run, says whether the right code runs. */
async function onDeployedBuild(container, run, log, expected) {
  const first = await look(container, run, log);
  if (!expected || !first || first.build === expected) return '';
  if (first.busy) {   // Why (review): the Worker knows the new stamp before the rollout ends; a restart would kill another run mid-search
    log.error(`hosted run ${run}: container build ${first.build} is busy with a run, not the deployed ${expected}: not run`);
    return `The container is busy with a run on build ${first.build}, not the deployed ${expected}`;
  }
  log.error(`hosted run ${run}: container build ${first.build} is not the deployed ${expected}: restarting it`);
  await container.destroy().catch(error => log.error(`hosted run ${run}: the restart said: ${error.message}`));   // it may have exited on its own: look again anyway
  const again = await look(container, run, log);
  if (!again || again.build === expected) return '';
  log.error(`hosted run ${run}: still build ${again.build} after a restart, not the deployed ${expected}: not run`);
  return `The container runs build ${again.build}, not the deployed ${expected}`;
}

const STOP_WAIT_MS = 3000;   // the container's stop is told a moment after its connection is lost
const EXITS = {137: ' (killed, often out of memory)', 143: ' (asked to stop)'};

/** The container's stop since `since`, in words, or '' when it did not stop (or cannot say). */
async function stopOf(container, since, waitMs) {
  if (typeof container.lastStop !== 'function') return '';
  for (let left = waitMs; ; left -= 500) {
    const stop = await container.lastStop().catch(() => null);
    if (stop?.at >= since) return `The container stopped with exit code ${stop.exitCode ?? 'unknown'}${EXITS[stop.exitCode] || ''}`;
    if (left <= 0) return '';
    await new Promise(done => setTimeout(done, 500));
  }
}

/** Tells the site why a run did not end well. It ends nothing (a search still running may yet post its result); once the container posted its own result the site refuses it. Never throws. */
async function tell({run, token, site} = {}, why, log, fetcher) {
  if (!fetcher || !site) return;
  try {
    const reply = await fetcher(`${site}/api/hosted/result`, {method: 'PUT', headers: {authorization: `Bearer ${token}`, 'content-type': 'application/json'}, body: JSON.stringify({error: why}), signal: AbortSignal.timeout(10000)});
    if (!reply.ok && reply.status !== 401) log.error(`hosted run ${run}: the site did not take the reason: ${reply.status}`);
  } catch (error) { log.error(`hosted run ${run}: the reason could not be sent: ${error.message}`); }
}

// `runner(account)` -> {fetch(request), destroy()}: the container instance for that account (one at a time per account); `options.build` = the stamp
// the deploy built (HOSTED_BUILD); `options.fetcher` = how the site is reached to tell why a run failed. -> {ok, failed} counts.
export async function consume(batch, runner, log = console, options = {}) {
  const done = {ok: 0, failed: 0}, checked = new Map();   // one check per account per batch: two messages never restart the same container twice
  await Promise.all(batch.messages.map(async message => {
    const {token, site, account} = message.body || {}, deadline = Date.now() + RUN_TIMEOUT_MS;
    let container = null, why = '', began = Infinity;   // began: when the search was sent; a stop before it (the restart of an old build) is not its reason
    try {
      container = runner(account);
      if (!checked.has(account)) checked.set(account, onDeployedBuild(container, message.body?.run, log, options.build));
      why = await checked.get(account);
      if (why) {
        done.failed++;
        await tell(message.body, why, log, options.fetcher);
        message.ack();
        return;
      }
      began = Date.now();
      const reply = await container.fetch(new Request('http://container/run', {method: 'POST', body: JSON.stringify({token, site}), signal: AbortSignal.timeout(Math.max(deadline - Date.now(), 1000))}));
      if (reply.ok) done.ok++;
      else {
        done.failed++;
        // Why (5 Nov 2026, hr 6/6 try 3): a container that answered 500 left only "POST http://container/run"; its status and the reason it gave say what to fix. The token never goes in a log.
        const said = (await reply.text().catch(() => '')).replaceAll(token || '\u0000', '[run token]').slice(0, 400);
        log.error(`hosted run ${message.body?.run}: container answered ${reply.status} ${said}`);
        why = `The container answered ${reply.status}: ${said}`;
      }
    } catch (error) {
      done.failed++;
      log.error(`hosted run ${message.body?.run}: ${error.message}`);
      why = error.name === 'TimeoutError' ? `The search was not done after ${RUN_TIMEOUT_MS / 60000} minutes, the time limit` : `The container could not be reached: ${error.message}`;
    }
    if (why) {
      const stop = container && began !== Infinity ? await stopOf(container, began, options.stopWaitMs ?? STOP_WAIT_MS) : '';
      await tell(message.body, stop ? `${stop}: ${why.replace(/^The container answered \d+: /, '')}` : why, log, options.fetcher);
    }
    message.ack();
  }));
  return done;
}
