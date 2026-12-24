// What the cloud browser may reach through this phone: public web addresses only. Never the phone itself, its Wi-Fi or a carrier's inside network.
const PORTS = new Set([80, 443]);

/** Pure: the IPv4 address at the end of an IPv6 one: '1.2.3.4' or '102:304' -> '1.2.3.4'; '' when there is none. */
function inside(end) {
  if (end.includes('.')) return end;
  const parts = /^(?:([0-9a-f]{1,4}):)?([0-9a-f]{1,4})$/.exec(end);
  return parts ? [parts[1] || '0', parts[2]].map(part => parseInt(part, 16)).flatMap(part => [part >> 8, part & 255]).join('.') : '';
}
/** Pure: is this IP address on the public internet? */
export function isPublicAddress(address) {
  const ip = String(address || '').toLowerCase().replace(/%.*$/, '').replace(/^\[|\]$/g, '');
  const v4 = /^(?:::ffff:)?(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(ip);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number);
    if ([a, b, c, d].some(n => n > 255)) return false;
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && (b === 168 || (b === 0 && c === 0))) || (a === 198 && (b === 18 || b === 19)));
  }
  if (ip.startsWith('64:ff9b::')) return isPublicAddress(inside(ip.slice(9)));   // a carrier's IPv4 over IPv6: the IPv4 address in it decides, or 10.0.0.1 written this way would pass
  return /^(2|3)[0-9a-f]{3}:/.test(ip);   // global unicast
}
/** Pure: -> '' when the phone may open it, else why not. The address it really connected to is checked again after (a name can point inside). */
export function refusal(host, port) {
  const name = String(host || '').toLowerCase();
  if (!PORTS.has(port)) return 'port';
  if (/^[\d.]+$/.test(name) || name.includes(':')) return isPublicAddress(name) ? '' : 'private address';
  return /^[a-z0-9_-]+(\.[a-z0-9_-]+)+\.?$/.test(name) && !/\.(local|localhost|internal|lan|home|arpa)\.?$/.test(name) ? '' : 'private name';
}
