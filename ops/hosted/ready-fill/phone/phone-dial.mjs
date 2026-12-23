// The server's end of the phone's network: dial(host, port) -> a Node stream that is a TCP connection made by the phone. No phone, no connection: it never falls back to the server's own network.
import http from 'node:http';
import https from 'node:https';
import {Duplex} from 'node:stream';
import {CHUNK, CLOSE, CREDIT, DATA, END, FAIL, OPEN, OPENED, WINDOW, credit, creditOf, frame, parse, text, untext} from './frames.mjs';

const OPEN_MS = 20000;

class PhoneStream extends Duplex {
  constructor(id, send, gone) { super({allowHalfOpen: true}); Object.assign(this, {id, tell: send, gone, credit: WINDOW, owed: 0, waiting: null}); }
  _read() { if (this.owed) { this.tell(credit(this.id, this.owed)); this.owed = 0; } }
  got(bytes) { this.owed += bytes.length; if (this.push(Buffer.from(bytes))) this._read(); }
  _write(chunk, _encoding, done) {
    const size = Math.min(chunk.length, CHUNK, this.credit);
    if (size > 0) { this.credit -= size; this.tell(frame(DATA, this.id, chunk.subarray(0, size))); }
    if (size === chunk.length) return done();
    const rest = () => this._write(chunk.subarray(size), _encoding, done);
    if (this.credit > 0) rest(); else this.waiting = rest;
  }
  more(count) { this.credit += count; const go = this.waiting; this.waiting = null; go?.(); }
  _final(done) { this.tell(frame(END, this.id)); done(); }
  _destroy(error, done) { this.gone(this.id); done(error); }
  // net.Socket's calls that node:http and node:tls make on a connection
  setTimeout() { return this; } setNoDelay() { return this; } setKeepAlive() { return this; } ref() { return this; } unref() { return this; }
}

/** One phone at a time; a newer connection of it replaces the older. */
export class PhoneNetwork {
  #ws = null; #streams = new Map(); #next = 0;
  get ready() { return this.#ws?.readyState === 1; }
  attach(ws) {
    this.#ws?.close(4000, 'replaced'); this.#cut();
    this.#ws = ws;
    ws.on('error', () => {});   // a broken connection closes; without a listener `ws` would throw and take the night's process with it
    ws.on('message', (data, binary) => { if (binary && ws === this.#ws) this.#receive(data); });
    ws.on('close', () => { if (ws === this.#ws) { this.#ws = null; this.#cut(); } });
  }
  #cut() { for (const {stream, fail} of [...this.#streams.values()]) { const error = new Error('the phone left'); fail(error); stream.destroy(error); } this.#streams.clear(); }
  #receive(data) {
    const got = parse(data), entry = got && this.#streams.get(got.stream);
    if (!entry) return;
    const {type, payload} = got, {stream} = entry;
    if (type === OPENED) entry.opened();
    if (type === FAIL) { const error = new Error(`the phone did not connect: ${untext(payload)}`); this.#streams.delete(got.stream); entry.fail(error); stream.destroy(); }
    if (type === DATA) stream.got(payload);
    if (type === CREDIT) stream.more(creditOf(payload));
    if (type === END) stream.push(null);
    if (type === CLOSE) { this.#streams.delete(got.stream); stream.destroy(); }
  }
  dial(host, port) {
    const ws = this.#ws;
    if (!this.ready) return Promise.reject(new Error('no phone is connected'));
    const id = this.#next = (this.#next + 1) >>> 0;
    const send = bytes => { if (ws.readyState === 1 && ws === this.#ws) ws.send(bytes); };
    const stream = new PhoneStream(id, send, each => { if (this.#streams.delete(each)) send(frame(CLOSE, each)); });
    stream.on('error', () => {});
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { reject(new Error('the phone took too long')); stream.destroy(); }, OPEN_MS);
      const end = act => value => { clearTimeout(timer); act(value); };
      this.#streams.set(id, {stream, opened: end(() => resolve(stream)), fail: end(reject)});
      send(frame(OPEN, id, text(JSON.stringify({host, port}))));
    });
  }
}

/** The egress floor's two agents over a dial: connections are kept and reused, because each new one costs the phone a TLS handshake. */
export function phoneAgents(dial) {
  const options = {keepAlive: true, maxSockets: 6};
  class Http extends http.Agent { createConnection({host, port}, done) { dial(host, Number(port)).then(socket => done(null, socket), done); } }
  class Https extends https.Agent { createConnection(given, done) { dial(given.host, Number(given.port)).then(socket => done(null, super.createConnection({...given, socket})), done); } }
  return {http: new Http(options), https: new Https(options)};
}
