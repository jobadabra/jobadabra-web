// Claude-only helper containers: the broker's horizontal scale-up (12 Dec 2026, bc).
// Why (owner, 12 Dec 2026: "can we make to automaticall upscale/downscale?", then on the 2.5-day replay: "The 4 GiB should be the minimum... and it should scale up",
// then "Horizontal for Claude (Recommended)"): a container's size is fixed when it starts, so growing the one container means emptying it first (about 1-2.5 min with no call
// running). Another container adds room without stopping anything. Codex stays in the main container: its login (auth.json) refreshes with a single-use token, so two containers
// refreshing it would lose it (one container, one login). Claude's login is a fixed token (CLAUDE_CODE_OAUTH_TOKEN) that any number of containers can read.
// Design: AiBroker's gate (PARALLEL slots) serves Codex and Claude as before. A Claude call that finds it full takes a slot here instead: helper 0 first, the next one only when
// it is full, so a burst wakes as few as it needs. Each helper is its own Durable Object (ClaudeHelper, worker.js) with its own container, started by its first call and asleep
// 3 min after its last one (lib/do-container.mjs SLEEP_MS): the scale-down. Past every helper's slots a call waits here, in arrival order with PR checks first (lib/queue.mjs).
import {slots} from './queue.mjs';

/** How many helper containers may run at once, and how many Claude calls each runs (the main container's measured 12; a Claude call uses no more memory than a Codex one). */
export const HELPERS = 3, HELPER_PARALLEL = 12;

/**
 * Takes the number of helpers and the slots of each; returns {acquire(lane, waitMs?) -> Promise<{release(), helper} | null>, stats() -> {slots, active, waiting, each}}.
 * `helper` is the index of the helper the call goes to: the lowest one with a free slot. `null` = waitMs passed before a slot came (nothing is held).
 */
export function helperPool(count = HELPERS, each = HELPER_PARALLEL) {
  const line = slots(count * each), busy = Array(count).fill(0);
  const take = release => {
    if (!release) return null;
    const helper = busy.findIndex(n => n < each);   // always one: the line admits at most count * each
    busy[helper]++;
    let done = false;
    return {helper, release: () => { if (done) return; done = true; busy[helper]--; release(); }};
  };
  return {
    acquire: async (lane, waitMs) => take(await line.acquire(lane, waitMs)),
    stats: () => ({...line.stats(), each: [...busy]}),
  };
}
