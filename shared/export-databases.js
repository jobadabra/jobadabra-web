// What of the saved search goes into a person's download: its databases, nothing else (api/hosted-export.js).
// Design: state.tgz is the cloud run's whole data folder (public repo src/hosted_run.py push_state), where the engine also keeps the tokens it was given for our own service
// (data/site_tokens.json) and working files. It is read as a stream, so a large database is never held unpacked, and packed again with the entries that pass.
// Invariants: an entry is let through by what it is, never kept out by name: a new file the engine writes stays out; a state that cannot be read throws, never passes through.
// Guard: test/unit/api/hosted-export.test.js.
const BLOCK = 512;
const DATABASE = /^data\/(?:[^/]+\/)*[^/]+\.sqlite(?:-wal|-shm)?$/;
const text = bytes => new TextDecoder().decode(bytes).split('\0')[0];
const padded = size => Math.ceil(size / BLOCK) * BLOCK;

/** -> the size and name a tar header states; `sum` checks that it is a header at all. */
function header(block) {
  const stated = parseInt(text(block.subarray(148, 156)).trim(), 8);
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : block[i];
  const size = parseInt(text(block.subarray(124, 136)).trim() || '0', 8);
  if (sum !== stated || !Number.isSafeInteger(size)) throw new Error('not a tar header');
  const prefix = text(block.subarray(257, 262)) === 'ustar' ? text(block.subarray(345, 500)) : '';
  return {size, type: String.fromCharCode(block[156] || 48), name: prefix ? `${prefix}/${text(block.subarray(0, 100))}` : text(block.subarray(0, 100))};
}

/** The `path=` of a pax block ("<length> path=<name>\n"), Python's way to write a long or non-ASCII name. */
const paxPath = bytes => new TextDecoder().decode(bytes).match(/(?:^|\n)\d+ path=([^\n]*)\n/)?.[1];

function onlyDatabases() {
  let held = new Uint8Array(0), left = 0, keep = false, ahead = [], longName = '', done = false;
  const join = (a, b) => { const out = new Uint8Array(a.length + b.length); out.set(a); out.set(b, a.length); return out; };
  return new TransformStream({
    transform(chunk, out) {
      let rest = held.length ? join(held, chunk) : chunk;
      while (!done && rest.length) {
        if (left) {   // inside a file's blocks
          const part = rest.subarray(0, Math.min(left, rest.length));
          if (keep) out.enqueue(part.slice());
          left -= part.length;
          rest = rest.subarray(part.length);
          continue;
        }
        if (rest.length < BLOCK) break;
        const block = rest.subarray(0, BLOCK);
        if (block.every(byte => !byte)) { done = true; break; }
        const entry = header(block), whole = BLOCK + padded(entry.size);
        if (entry.type === 'x' || entry.type === 'g' || entry.type === 'L' || entry.type === 'K') {   // a block about the next entry: read whole
          if (entry.size > 65536) throw new Error('tar: a name block too large');
          if (rest.length < whole) break;
          const body = rest.subarray(BLOCK, BLOCK + entry.size);
          if (entry.type === 'x') { longName = paxPath(body) ?? longName; ahead.push(rest.slice(0, whole)); }
          if (entry.type === 'L') { longName = text(body); ahead.push(rest.slice(0, whole)); }
          rest = rest.subarray(whole);
          continue;
        }
        const name = longName || entry.name;
        keep = entry.type === '0' && DATABASE.test(name) && !name.split('/').includes('..');
        if (keep) { for (const one of ahead) out.enqueue(one); out.enqueue(block.slice()); }
        ahead = []; longName = '';
        left = padded(entry.size);
        rest = rest.subarray(BLOCK);
      }
      held = done ? new Uint8Array(0) : rest.slice();
    },
    flush(out) {
      if (!done && (left || held.length)) throw new Error('tar: cut off');
      out.enqueue(new Uint8Array(2 * BLOCK));
    },
  });
}

/** The bytes in pieces, as views: `new Response(bytes)` would copy all of them, once for each pass. */
function pieces(bytes) {
  let at = 0;
  return new ReadableStream({pull(out) { if (at >= bytes.length) out.close(); else { out.enqueue(bytes.subarray(at, at + 65536)); at += 65536; } }});
}
const filtered = bytes => pieces(bytes).pipeThrough(new DecompressionStream('gzip')).pipeThrough(onlyDatabases());

/** state.tgz bytes -> a function giving a tar.gz of its databases only, as a stream. The state is read through once first, so one that cannot be read throws here,
 *  before anything is counted or sent; the packed output is then never held whole (the Worker has 128 MB and a saved search may be 50). */
export async function databasesOnly(bytes) {
  await filtered(bytes).pipeTo(new WritableStream());
  return () => filtered(bytes).pipeThrough(new CompressionStream('gzip'));
}

const base64 = bytes => {
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
};

/** -> a stream of `before`, what `source` gives as one base64 text, then `after`: the large part of a file is never held as one string. */
export function streamed(before, source, after) {
  const utf8 = new TextEncoder(), reader = source.getReader();
  let begun = false, carry = new Uint8Array(0);
  return new ReadableStream({
    async pull(out) {
      if (!begun) { begun = true; out.enqueue(utf8.encode(before)); return; }
      const {done, value} = await reader.read();
      if (done) { out.enqueue(utf8.encode(base64(carry) + after)); out.close(); return; }
      const joined = new Uint8Array(carry.length + value.length);
      joined.set(carry); joined.set(value, carry.length);
      const whole = joined.length - joined.length % 3;
      carry = joined.slice(whole);
      out.enqueue(utf8.encode(base64(joined.subarray(0, whole))));
    },
    cancel: reason => reader.cancel(reason),
  });
}
