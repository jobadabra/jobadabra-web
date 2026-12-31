// The broker's container on Cloudflare's durable_object scheduling policy (ctx.container): what the @cloudflare/containers Container class gives CodexBroker, rebuilt for AiBroker.
// Why (13 Nov 2026, owner: "then, explore and try" Cloudflare's custom instance types; asked via AskUserQuestion: "Measure, then migrate (Recommended)", then "Yes, start PR 1/3 (Recommended)"):
// with 16 Claude slots the 2 vCPU container peaked at 1.94-1.99 vCPU (13 Nov 00:21, 00:25Z; memory 2.2 of 6 GiB). The old policy needs 3 GiB a vCPU (4 vCPU = 12 GiB, paid while awake);
// this one takes any size up to the account's 4 vCPU / 12 GiB, and CPU is billed by use, so 4 vCPU at the same 6 GiB costs about nothing more. The Container class does not run on this policy.
// Design: one container per broker object. A call needs it: started once (allowed hosts first, then start, then ready on GET /health, then onStart) and shared by every call that waits;
// a container this object did not start (a restart of the object) is used as it is. The image it was started from is stored: an object that wakes to a container of an older image
// (a deploy; containers on this policy take no part in Cloudflare's rollouts), or of other env (a secret put or rotated: env reaches a container only at start), sends it SIGTERM, and container/server.mjs drains it (new calls refused with x-broker-draining, which
// worker.js toContainer sends again until the next container takes them).

import {noteRefusal} from './refusal-log.mjs';

/**
 * The size AiBroker's container starts with (Cloudflare's runtime field names).
 * Why 4 GiB (11 Dec 2026, bc; owner on Cloudflare's budget alert, $21.47 of which ~$17 was this container's memory: "Make it cheaper (Recommended)", then "Both PRs (Recommended)"):
 * memory is billed on what is reserved for as long as the container is up (11.7 h a day), not on what it uses. worker.js PARALLEL is held to the measured peaks below
 * (test/unit/workers/ai-broker/do-container.test.js). CPU is billed by use, so the 4 vCPU cost nothing while idle and stay.
 */
export const INSTANCE = {vcpu: 4, memoryMib: 4096, diskMb: 4000};
/**
 * The container's measured peak memory (MiB) in any minute with at most N Codex calls running: Cloudflare's per-minute container metrics against the broker's Codex call log
 * (containerMs), 9 Dec 21:00 - 10 Dec 19:00Z, before CODEX_PARALLEL, when nearly every call was Codex (the worst minute, 10 Dec 08:08Z, ran only search-personas Codex calls).
 * Not a per-call rate: memory per call varied from ~200 MiB (21 calls: 4.7 GiB) to ~380 MiB (8 calls: 3.4 GiB), so the envelope is what is relied on. Idle: ~430 MiB.
 */
export const MEASURED_PEAK_MIB = {8: 3505, 12: 3570, 13: 3956, 14: 4200, 21: 4829};
/** What a peak must leave free in INSTANCE.memoryMib: past 100% the container is killed with every call in it. */
export const HEADROOM_MIB = 512;
/**
 * How long a new container may take to answer GET /health, and how long it stays up after the last call.
 * Why 3 min (11 Dec 2026, bc, same decision): the 10 min of the old class's sleepAfter kept the container up 10.9 h a day in a replay of 15 Nov-10 Dec's active minutes; 3 min keeps it
 * up 8.9 h (-18%) for ~23 starts a day instead of ~14. A start costs no call: it waits for the start, which READY_MS bounds well inside the callers' 180 s.
 */
export const READY_MS = 30_000, SLEEP_MS = 180_000;
const POLL_MS = 250;

/**
 * A SHA-256 digest of the env a container is started with (names and values, sorted), so a later wake can tell a changed secret without ever storing one. -> hex.
 * Why (13 Nov 2026, coordinator sa: "drain the container when the set of secret NAMES given to it changes (as for the image), so a new or rotated secret reaches the next container
 * without a manual step"): CLAUDE_API_KEY was put while a container ran; env reaches a container only at start, so the paid lane answered paid-failed (run 43468806536).
 * Values are hashed too, so a rotated CLAUDE_CODE_OAUTH_TOKEN drains it as well.
 */
export async function envDigest(env = {}) {
  const text = JSON.stringify(Object.entries(env).filter(([, value]) => value != null).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

/** A WorkerEntrypoint that passes a request on only to `hosts` (the container's one way out); AiBroker registers it for each host. */
export const allowHosts = (Entrypoint, hosts) => class extends Entrypoint {
  fetch(request) {
    const host = new URL(request.url).hostname;
    return hosts.includes(host) ? fetch(request).then(reply => noteRefusal(host, reply)) : new Response('host not allowed', {status: 403});   // the reply itself goes back, a websocket upgrade too
  }
};

/**
 * A Durable Object base (`Base` = cloudflare:workers DurableObject) with the members the broker uses from the Container class: containerFetch, stop and the onStart hook.
 * The subclass sets `defaultPort`, `allowedHosts`, `envVars`; the Worker exports the allow-hosts entrypoint as `AllowHosts` (ctx.exports).
 */
export const doContainer = Base => class extends Base {
  #ready = null;   // the start in flight or done, shared by every call; null = nothing started by this object
  #up = false;     // #ready has settled with a container up: once that container is gone, the next call starts a new one

  constructor(ctx, env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile?.(() => this.wake());
  }

  /** On every wake of the object: a running container of an older image or other env (a secret put or rotated) is told to drain; one of both current keeps running and gets its sleep timer back. */
  async wake() {
    const box = this.ctx.container;
    if (!box?.running) return;
    const [image, env] = await Promise.all([this.ctx.storage.get('containerImage'), this.ctx.storage.get('containerEnv')]);
    if (image !== box.images?.base || env !== await envDigest(this.envVars)) { box.signal(15); return; }
    await box.setInactivityTimeout(SLEEP_MS);
  }

  /** Sends a request to the container, starting it first when none runs. */
  async containerFetch(url, init) {
    const box = this.ctx.container;
    if (this.#up && !box.running) { this.#ready = null; this.#up = false; }   // it slept, crashed or drained away
    // A start in flight is shared, never repeated: `running` turns true only midway through boot(). A container this object did not start (it woke to one) is used as it is: ready, or draining (it says so per call).
    this.#ready ||= (box.running ? Promise.resolve() : this.boot()).then(() => { this.#up = true; });
    try { await this.#ready; } catch (error) { this.#ready = null; throw error; }
    try { return await box.getTcpPort(this.defaultPort).fetch(url, init); }
    finally { box.setInactivityTimeout(SLEEP_MS).catch(() => {}); }   // Gitar on #606: the old class renewed sleepAfter on every request; renewed here too, whatever the runtime counts from
  }

  /** Allowed hosts, start, ready, onStart: in that order, once per container. */
  async boot() {
    const box = this.ctx.container, allow = this.ctx.exports.AllowHosts;
    for (const host of this.allowedHosts) await box.interceptOutboundHttps(host, allow);   // internet off: only these names resolve, and only through the entrypoint
    box.start({image: box.images.base, instance: INSTANCE, enableInternet: false, env: this.envVars});
    // Gitar on #606: a step that fails after start() must not leave a running container that the next call would take as ready (no login restored): it is destroyed, and the next call starts over.
    try {
      await this.ctx.storage.put('containerImage', box.images.base);
      await this.ctx.storage.put('containerEnv', await envDigest(this.envVars));
      await box.setInactivityTimeout(SLEEP_MS);
      const until = Date.now() + READY_MS;
      for (;;) {
        try { if ((await box.getTcpPort(this.defaultPort).fetch('http://c/health')).ok) break; } catch { /* not listening yet */ }
        if (!box.running || Date.now() >= until) throw new Error(`container not ready after ${Math.round((Date.now() - until + READY_MS) / 1000)} s`);
        await new Promise(resolve => setTimeout(resolve, POLL_MS));
      }
      await this.onStart?.((url, init) => box.getTcpPort(this.defaultPort).fetch(url, init));   // not containerFetch: that one waits for this very start
    } catch (error) {
      await box.destroy(error).catch(() => {});
      throw error;
    }
  }

  // The one door from this object to its container for a call (AiBroker's and, since 12 Dec 2026, each ClaudeHelper's; the subclass sets drainWaitMs and drainPollMs). Design (8 Nov 2026, bd; the container half is in container/server.mjs):
  //   serving -> (deploy: SIGTERM) -> draining -> gone -> next container serving.
  //   Owner of a call: the container that ACCEPTED it, until it replies. A draining container accepts no new call: it answers `x-broker-draining` before starting anything, so that call has no owner yet and is sent again here, until a container accepts it (the next one starts on the first request after the old one is gone). Nothing is retried that a container accepted: a cut call is never sent twice. No counter moves on a refusal (the week and day counts are written once, from an answer).
  async toContainer(path, payload, refused = () => {}) {
    const until = Date.now() + this.drainWaitMs;
    for (;;) {
      const reply = await this.containerFetch(`http://c${path}`, {method: 'POST', body: payload});
      if (!reply.headers.get('x-broker-draining')) return reply;
      refused();   // the container this call goes to next is a new one, which has answered nothing yet
      if (Date.now() >= until) return reply;   // still draining after the wait: the 503 `draining` stands, and codexStep passes it on like any start-up failure
      await new Promise(resolve => setTimeout(resolve, this.drainPollMs));
    }
  }


  /** The owner's kill test (/admin/stop): the container goes, the stored login stays. */
  async stop() {
    this.#ready = null; this.#up = false;
    await this.ctx.container.destroy();
  }
};
