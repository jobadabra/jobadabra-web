// The Ready to send runner Worker (spec docs/superpowers/specs/2026-10-17-ready-to-send.md): consumes the Queue "apply-runs" and starts one night's container per message (api/ready-consume.js has the logic), and carries the owner's
// morning calls to that container: the site Worker reaches it through a service binding only (workers_dev is off, there is no public route). NOT DEPLOYED: it needs a Queue and a Worker on the Cloudflare account, which the owner has not agreed to yet.
// A separate Worker because the Container class needs @cloudflare/containers, which the site's tests cannot load.
import {Container, getContainer} from '@cloudflare/containers';
import {DurableObject} from 'cloudflare:workers';
import {consume} from '../../api/ready-consume.js';
import {heldForm, recordOf} from './held.mjs';

export class Browser extends Container {
  defaultPort = 8080;
  sleepAfter = '3h';   // the filled tabs are held until the morning; each request from the owner renews it, and "close" ends it at once
}

/** A run whose filled form stays open for the person, up to 24 h and through our own deploys (held.mjs). */
export class Held extends heldForm(DurableObject) {}
const heldOf = (env, night) => env.HELD.get(env.HELD.idFromName(night));

const TO_CONTAINER = {live: 'ws', net: 'net', handoff: 'handoff', held: 'state', close: 'close'};   // what the site Worker asks -> the container's path

export default {
  async queue(batch, env) { await consume(batch, (night, hold) => hold ? heldOf(env, night) : getContainer(env.READY, night), console, env.ONLY_SITE); },
  async fetch(request, env) {
    const url = new URL(request.url), path = TO_CONTAINER[url.pathname.slice(1)], night = url.searchParams.get('batch');
    if (!night || (!path && url.pathname !== '/report')) return new Response('Not found', {status: 404});
    const call = new Request(`http://container/${path}?t=${encodeURIComponent(url.searchParams.get('t') || '')}&job=${encodeURIComponent(url.searchParams.get('job') || '')}${url.searchParams.get('by') === 'person' ? '&by=person' : ''}`, request);
    if (path === 'close' && url.searchParams.get('hold')) return heldOf(env, night).fetch(call);   // the site knows this run is held: a look that failed must never send its close to an empty server, whose "no" read as closed (Codex on jobadabra-web #783)
    const record = await recordOf(async () => heldOf(env, night).report());   // the object that holds the form says so itself: no flag here can disagree with it
    if (url.pathname === '/report') return Response.json({ok: true, form: record});
    if (record && !record.ended) return heldOf(env, night).fetch(call);   // it ends itself (held.mjs); once ended, the run may be filled again in a server of the usual kind
    const container = getContainer(env.READY, night);
    const reply = await container.fetch(call);
    if (path === 'close' || [401, 410].includes(reply.status)) await container.stop().catch(() => {});   // 410 (or 401 from an older image: the site's token is always right): the call woke a fresh container that holds no night; it is not kept awake for 3 h
    return reply;
  },
};
