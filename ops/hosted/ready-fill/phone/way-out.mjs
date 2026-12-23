// A kept form's way out while its person watches on their phone: the phone's mobile network, otherwise the server's own as always (owner, 23 Dec 2026: "While you watch").
// Invariant: while a phone is connected, and GRACE_MS after it left, nothing goes by the server's address: a press made as the phone's signal drops fails (502), it is never sent from elsewhere.
import {PhoneNetwork, phoneAgents} from './phone-dial.mjs';

export const GRACE_MS = 120000;

/** -> {agents() for the egress floor (null = the server's own network), attach(ws) the phone's connection, close()}. */
export function wayOut({now = Date.now, log = () => {}, graceMs = GRACE_MS} = {}) {
  const network = new PhoneNetwork(), agents = phoneAgents((host, port) => network.dial(host, port));
  let left = null, used = false;
  return {
    agents: () => used && (network.ready || (left !== null && now() - left < graceMs)) ? agents : null,
    attach(ws) {
      network.attach(ws); used = true;
      log('phone connected');
      ws.on('close', () => { left = now(); log('phone left'); });
      ws.on('message', (data, binary) => { if (!binary && String(data) === 'ping') ws.send('pong'); });
    },
    close() { agents.http.destroy(); agents.https.destroy(); },
  };
}

/** Pure: may this upgrade bring a phone's network? Only the person (never a link's watcher), only for a form that is kept. `url`'s night token was checked by the caller. */
export const takesPhone = (url, {way, night}) => url.pathname === '/net' && url.searchParams.get('by') === 'person' && !!way && !!night?.held.size;
