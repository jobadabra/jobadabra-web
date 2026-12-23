// The one wire format between the phone (its mobile network) and the cloud browser: many TCP connections over one WebSocket. A frame is [type: 1 byte][stream: 4 bytes][payload].
// Runs in React Native and in Node, so it uses Uint8Array only. Flow control is by credit: a side never has more than WINDOW bytes of one stream unread by the other.
export const OPEN = 1, OPENED = 2, FAIL = 3, DATA = 4, END = 5, CLOSE = 6, CREDIT = 7;
export const WINDOW = 256 * 1024, CHUNK = 32 * 1024;

export function frame(type, stream, payload = new Uint8Array(0)) {
  const out = new Uint8Array(5 + payload.length);
  new DataView(out.buffer).setUint32(1, stream);
  out[0] = type; out.set(payload, 5);
  return out;
}
/** -> {type, stream, payload}, or null for something that is not a frame. */
export function parse(data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.length < 5) return null;
  return {type: bytes[0], stream: new DataView(bytes.buffer, bytes.byteOffset).getUint32(1), payload: bytes.subarray(5)};
}
export const text = value => new TextEncoder().encode(value);
export const untext = bytes => new TextDecoder().decode(bytes);
export const credit = (stream, count) => { const out = new Uint8Array(4); new DataView(out.buffer).setUint32(0, count); return frame(CREDIT, stream, out); };
export const creditOf = payload => new DataView(payload.buffer, payload.byteOffset).getUint32(0);
