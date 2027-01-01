// The app's link key, for a row the site makes itself: the same job's URL whatever tracking parameters, trailing slash or host case it came with (jobadabra src/notion/dedupe.py normalize_url).
// Invariant: it answers exactly as the app does, or the computer and the site would make two rows for one job. Guard: test/unit/shared/store/act.test.js compares the two.
const TRACKING = ['utm_', 'gh_src', 'gh_jid_src', 'ref', 'source', 'src', 'lever-source', 'trk', 'fbclid', 'gclid'];
const IDENTIFYING_FRAGMENT = /\/|^jp-|^job:|[0-9a-f]{12,}/i;
const PARTS = /^([A-Za-z][A-Za-z0-9+.-]*):(?:\/\/([^/?#]*))?([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/s;

const utf8 = new TextDecoder();
const unquote = text => text.replaceAll('+', ' ').replace(/(?:%[0-9A-Fa-f]{2})+/g, run => utf8.decode(new Uint8Array(run.match(/[0-9A-Fa-f]{2}/g).map(one => parseInt(one, 16)))));
const quote = text => encodeURIComponent(text.toWellFormed()).replace(/[!'()*]/g, one => `%${one.charCodeAt(0).toString(16).toUpperCase()}`).replaceAll('%20', '+');
const order = (a, b) => { const x = [...a], y = [...b]; for (let n = 0; n < Math.min(x.length, y.length); n++) if (x[n] !== y[n]) return x[n].codePointAt(0) - y[n].codePointAt(0); return x.length - y.length; };

export function urlKey(url) {
  const said = String(url ?? '').trim(), found = PARTS.exec(said.replace(/[\t\r\n]/g, ''));
  if (!found) return said;
  const [, scheme, host = '', path, query = '', fragment = ''] = found;
  const kept = query.split('&').filter(Boolean).map(pair => { const at = pair.indexOf('='); return at < 0 ? [unquote(pair), ''] : [unquote(pair.slice(0, at)), unquote(pair.slice(at + 1))]; })
    .filter(([name]) => !TRACKING.some(start => name.toLowerCase().startsWith(start))).sort((a, b) => order(a[0], b[0]) || order(a[1], b[1]));
  const netloc = host.toLowerCase(), scheme_ = scheme.toLowerCase();
  let route = path.replace(/\/+$/, '') || '/';
  if (netloc || ['http', 'https', 'ftp', 'file'].includes(scheme_)) route = `//${netloc}${route.startsWith('/') ? route : `/${route}`}`;
  const asked = kept.map(([name, value]) => `${quote(name)}=${quote(value)}`).join('&');
  return `${scheme_}:${route}${asked ? `?${asked}` : ''}${IDENTIFYING_FRAGMENT.test(fragment) ? `#${fragment}` : ''}`;
}
