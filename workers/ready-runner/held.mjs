// A filled form that waits for the person, kept open on our servers for up to 24 hours: one container per run, on Cloudflare's durable_object policy, so a deploy of ours never replaces it (private spec jobadabra-lab docs/superpowers/specs/2026-12-21-always-on-held-forms.md).
// Owner, 21 Dec 2026: "Build it.. It should be part of initial free trial, but after that only part of the Pro version". This is step 1 of 4: made-up test installs and our own practice form only (shared/ready-test.js holds).
// Design: idle -> begin -> open -> (closed | time | lost | empty | failed). The record in this object's storage is the one owner of that state; a run is begun once, and an ended one never starts again.
//   A new image is NOT a reason to stop (the AI broker's lib/do-container.mjs drains for one: its calls are seconds, this page is a person's work). The runtime stops a container IDLE_MS after this object
//   last did something, so the alarm looks in every CHECK_MS; an alarm that stops firing therefore ends the container, and the cost, within the hour.
// Invariants: never more than HOLD_MS; the record holds times, counts and one word for the end, never an answer, an address or the night's token. Guard: test/unit/api/ready/ready-held.test.js.

/** The size a held form runs in: the nights' vCPU (wrangler.jsonc: the form is filled here too), on 4 GiB (three filled tabs took about 1.3 GB). A day of holding costs no more than on 0.5 vCPU: memory is paid by its size, CPU only while it works, and an open page used 0.1 vCPU (21 Dec 2026). shared/cloud-health.js SIZE_FROM_CODE carries the memory. */
export const INSTANCE = {vcpu: 4, memoryMib: 4096, diskMb: 8000};
export const HOLD_MS = 24 * 3600_000, CHECK_MS = 10 * 60_000, IDLE_MS = 3600_000, READY_MS = 60_000;
const PORT = 8080, POLL_MS = 500, RECORD = 'form';
const gone = why => Response.json({ok: false, error: `gone: ${why}`}, {status: 410});

/** Pure: one look at the pages against the first look: how many are still the very same document, with nothing lost from their fields. */
export function compare(first, pages) {
  const same = first.filter((page, i) => pages[i]?.opened === page.opened);
  return {pages: first.length, same: same.length, whole: first.filter((page, i) => pages[i]?.opened === page.opened && pages[i].filled >= page.filled).length};
}

const ASK_MS = 5000, ANSWER_MS = 4000;   // the second is the container's, inside the site's ten seconds for a close (api/ready-hold.js)
/** `work`, or an Error once `ms` went by without its answer. */
async function within(work, ms) {
  let timer;
  try { return await Promise.race([work, new Promise((_, no) => { timer = setTimeout(() => no(new Error('no answer')), ms); })]); } finally { clearTimeout(timer); }
}
/**
 * What `ask()` (a run's own object: its report) says of a held form: its record, or null when it holds none. Asked before every call to a night's container, so it never throws and never waits long:
 * a fault of the held forms leaves every other night as it was. `failed` (its word in the log).
 */
export async function recordOf(ask, {ms = ASK_MS, failed = why => console.error(`held forms: ${why}`)} = {}) {
  try { return await within(ask(), ms); } catch (error) { failed(error.message); return null; }
}

/** The Durable Object (`Base` = cloudflare:workers DurableObject; a test passes its own). `now` is the clock. */
export const heldForm = (Base, {now = Date.now, answerMs = ANSWER_MS, log = line => console.log(JSON.stringify(line))} = {}) => class extends Base {
  constructor(ctx, env) {
    super(ctx, env);
    // A deploy restarts this object, never its container: the runtime forgets the idle time with the object, so it is given again.
    if (ctx.container?.running) ctx.blockConcurrencyWhile(() => ctx.container.setInactivityTimeout(IDLE_MS));
  }

  #port(path, init) { return this.ctx.container.getTcpPort(PORT).fetch(path instanceof Request ? path : new Request(`http://container${path}`, init)); }
  #record() { return this.ctx.storage.get(RECORD); }

  /** What is known of this run's form, or null when it was never held here. Wakes no container. */
  async report() { return await this.#record() || null; }

  /** POST /run starts the container once; every other call only ever reaches a form that is open. */
  async fetch(request) {
    const path = new URL(request.url).pathname, record = await this.#record();
    if (path === '/run') return record ? Response.json({ok: false, error: 'already begun'}, {status: 409}) : this.#begin(request);
    if (!record && path === '/close') await this.ctx.storage.put(RECORD, {began: now(), until: now(), checks: 0, ended: 'closed', endedAt: now()});   // closed before its start arrived: a late /run starts nothing (Codex on jobadabra-web #783)
    if (!record || record.ended) return gone(record ? `the form ended (${record.ended})` : 'nothing was held here');
    if (!this.ctx.container.running) { await this.#end('lost'); return gone('the server stopped'); }
    if (path !== '/close') return this.#port(request);
    const reply = await within(this.#port(request), answerMs).catch(() => null);
    if (!reply) { await this.#end('closed'); return Response.json({ok: true}); }   // a frozen server cannot read the token and must not run on for a day: only our own site reaches this object (no public route)
    if (reply.ok) await this.#end('closed');   // a wrong token closes nothing
    return reply;
  }

  async #begin(request) {
    const at = now(), box = this.ctx.container;
    await this.ctx.storage.put(RECORD, {began: at, until: at + HOLD_MS, checks: 0});   // before the start: a second message meanwhile begins nothing
    await this.ctx.storage.setAlarm(at + CHECK_MS);   // before it too: a deploy in the middle of a start restarts this object, and the container must not be left with nobody looking
    try {
      box.start({image: box.images.base, instance: INSTANCE, enableInternet: true});   // which addresses the browser may reach is the egress floor's (hosted/ready-fill/egress-floor.mjs)
      await box.setInactivityTimeout(IDLE_MS);
      await this.#listening(at + READY_MS);
      const reply = await this.#port(request);
      if (!reply.ok) throw new Error(`the run was refused (${reply.status})`);
      return reply;
    } catch (error) {   // nothing may stay up that nobody looks after
      await this.#end('failed');
      throw error;
    }
  }

  async #listening(until) {
    for (;;) {
      try { if ((await within(this.#port('/health'), answerMs)).ok) return; } catch { /* not listening yet */ }
      if (!this.ctx.container.running || now() >= until) throw new Error('the container did not answer');
      await new Promise(resolve => { setTimeout(resolve, POLL_MS); });
    }
  }

  /** The look every CHECK_MS: ends the form at its time or when its server is gone, else notes whether the page is still the same one. */
  async alarm() {
    const record = await this.#record();
    if (!record) return;
    if (record.ended) { await this.#stop(); return; }
    if (!this.ctx.container.running) { await this.#end('lost'); return; }
    if (now() >= record.until) { await this.#end('time'); return; }
    const said = await within(this.#port('/health?pages=1').then(reply => reply.json()), answerMs).catch(() => null), pages = said?.pages;   // no answer this time is only noted: `running` above tells a stopped one
    if ((await this.#record()).ended) return;   // closed while this look waited: its end stays as it was told
    if (said && !['running', 'starting'].includes(said.state) && !pages?.length) { await this.#end(said.state === 'failed' ? 'failed' : 'empty'); return; }   // no form was filled: nothing to hold
    const next = {...record, checks: record.checks + 1, checkedAt: now(), ...(pages ? {} : {silent: (record.silent || 0) + 1})};
    if (pages?.length && !record.first) next.first = pages;
    if (pages && next.first) next.last = compare(next.first, pages);
    await this.ctx.storage.put(RECORD, next);
    log({what: 'held form', minutes: Math.round((now() - record.began) / 60_000), silent: !pages, ...next.last});
    await this.ctx.storage.setAlarm(Math.min(now() + CHECK_MS, record.until));
  }

  /** The container goes; one that did not is tried again at the next look. */
  async #stop() {
    if (!this.ctx.container.running) return;
    try { await this.ctx.container.destroy(); } catch (error) { log({what: 'held form not stopped', why: error.message}); await this.ctx.storage.setAlarm(now() + CHECK_MS); }
  }

  async #end(why) {
    const record = await this.#record();
    if (record.ended) return;
    await this.ctx.storage.put(RECORD, {...record, ended: why, endedAt: now()});
    await this.ctx.storage.deleteAlarm();
    await this.#stop();
    log({what: 'held form ended', why, minutes: Math.round((now() - record.began) / 60_000), ...record.last});
  }
};
