// The phone's end of the network: opens the TCP connections the cloud browser asks for and carries their bytes. HTTPS stays encrypted from our server to the site: the phone sees host names and sizes only.
// `openSocket(host, port)` -> {remoteAddress, read() -> Uint8Array | null at the end, write(bytes), finish(), close()} (modules/mobile-socket on a phone; node:net in the test).
import {CHUNK, CLOSE, CREDIT, DATA, END, FAIL, OPEN, OPENED, WINDOW, credit, creditOf, frame, parse, text, untext} from './frames.mjs';
import {isPublicAddress, refusal} from './allowed.mjs';

const MAX_STREAMS = 128;

/** -> {receive(data), closeAll(), stats: {bytes, open, hosts, refused}}. Past `limitBytes` nothing more is opened or carried. */
export function phoneEnd({send, openSocket, limitBytes = 200e6, onChange = () => {}}) {
  const streams = new Map(), stats = {bytes: 0, open: 0, hosts: [], refused: 0};
  const changed = () => { stats.open = streams.size; onChange(stats); };
  const drop = (id, tell = true) => {
    const stream = streams.get(id);
    if (!stream) return;
    streams.delete(id); stream.gone = true; stream.wake?.();
    stream.socket?.close();
    if (tell) send(frame(CLOSE, id));
    changed();
  };
  const count = (id, bytes) => { stats.bytes += bytes; if (stats.bytes >= limitBytes) for (const each of [...streams.keys()]) drop(each); return streams.has(id); };
  const refuse = (id, why) => { stats.refused++; send(frame(FAIL, id, text(why))); changed(); };

  async function pump(id, stream) {
    for (;;) {
      while (stream.credit <= 0 && !stream.gone) await new Promise(resolve => { stream.wake = resolve; });
      if (stream.gone) return;
      const bytes = await stream.socket.read(Math.min(CHUNK, stream.credit));
      if (stream.gone) return;
      if (!bytes) { stream.readDone = true; send(frame(END, id)); if (stream.writeDone) drop(id, false); return; }
      stream.credit -= bytes.length;
      if (!count(id, bytes.length)) return;
      send(frame(DATA, id, bytes)); changed();
    }
  }
  async function open(id, {host, port}) {
    if (streams.has(id)) return;
    const why = stats.bytes >= limitBytes ? 'data limit reached' : streams.size >= MAX_STREAMS ? 'too many connections' : refusal(host, port);
    if (why) { refuse(id, why); return; }
    const stream = {credit: WINDOW, writes: Promise.resolve(), gone: false};
    streams.set(id, stream); changed();
    try {
      const socket = await openSocket(host, port);
      if (stream.gone) { socket.close(); return; }
      stream.socket = socket;
      if (!isPublicAddress(socket.remoteAddress)) throw new Error('private address');
    } catch (error) {
      if (stream.gone) return;
      streams.delete(id); stream.socket?.close();
      refuse(id, String(error?.message || error).slice(0, 120));
      return;
    }
    stats.hosts = [host, ...stats.hosts.filter(each => each !== host)].slice(0, 30);
    send(frame(OPENED, id)); changed();
    pump(id, stream).catch(() => drop(id));
  }
  function receive(data) {
    const got = parse(data);
    if (!got) return;
    const {type, stream: id, payload} = got, stream = streams.get(id);
    if (type === OPEN) { let asked; try { asked = JSON.parse(untext(payload)); } catch { return refuse(id, 'bad request'); } return void open(id, asked); }
    if (!stream?.socket) { if (type === CLOSE) drop(id, false); return; }
    if (type === CREDIT) { stream.credit += creditOf(payload); stream.wake?.(); }
    if (type === CLOSE) drop(id, false);
    if (type === DATA) {
      const bytes = payload.slice();
      stream.writes = stream.writes.then(() => stream.gone ? null : stream.socket.write(bytes)).then(() => { if (!stream.gone && count(id, bytes.length)) { send(credit(id, bytes.length)); changed(); } });
      stream.writes.catch(() => drop(id));
    }
    if (type === END) { stream.writeDone = true; stream.writes = stream.writes.then(() => { if (stream.gone) return; stream.socket.finish(); if (stream.readDone) drop(id, false); }); stream.writes.catch(() => drop(id)); }
  }
  return {receive, stats, closeAll: () => { for (const id of [...streams.keys()]) drop(id, false); }};
}
