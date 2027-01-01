// The prepare runner Worker (off; NOT DEPLOYED, and no workflow deploys it): one container per job, reached by the site Worker through a service binding only (workers_dev off, no public route).
// To switch on, the owner deploys it and adds to workers/www/wrangler.toml: a service binding PREPARE_RUNNER to "prepare-runner" and the var PREPARE_JOBS = "owner".
// A separate Worker because the Container class needs @cloudflare/containers, which the site's tests cannot load. The run token is passed on as given and never logged.
import {Container, getContainer} from '@cloudflare/containers';

export class Prepare extends Container {
  defaultPort = 8080;
  sleepAfter = '10m';   // it answers at once and works on; a run is over well within this
}

export default {
  async fetch(request, env) {
    if (request.method !== 'POST' || new URL(request.url).pathname !== '/run') return new Response('Not found', {status: 404});
    const body = await request.text();
    let token; try { token = JSON.parse(body).token; } catch { return new Response('Bad request', {status: 400}); }
    const [, run] = String(token || '').split('~');
    if (!run) return new Response('Bad request', {status: 400});
    return getContainer(env.PREPARE, run).fetch(new Request('http://container/run', {method: 'POST', body}));
  },
};
