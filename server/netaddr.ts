// Addresses that are this machine or a network behind it (loopback, private, CGNAT/tailnet, link-local, multicast):
// a request the service makes for a person must not reach them (email.ts's mail servers, a custom speech address).
import net from 'node:net';

export function internalAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || a >= 224;
  }
  if (!net.isIPv6(ip)) return false;
  // Every spelling of the same address counts the same: ::1, 0::1 and 0:0:0:0:0:0:0:1 are one loopback,
  // and an IPv4-mapped address (::ffff:127.0.0.1, ::ffff:7f00:1) is that IPv4.
  const g = ipv6Groups(ip);
  if (!g) return false;
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return internalAddress([g[6] >> 8, g[6] & 255, g[7] >> 8, g[7] & 255].join('.'));
  const zero = g.every((x) => x === 0);
  const loopback = g.slice(0, 7).every((x) => x === 0) && g[7] === 1;
  return zero || loopback || (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xff00) === 0xff00;
}

/** The 8 groups of an IPv6 address, whatever its spelling; null when it is none. */
function ipv6Groups(ip: string): number[] | null {
  let x = ip.toLowerCase();
  const v4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(x);
  if (v4) x = `${x.slice(0, v4.index)}${((+v4[1] << 8) | +v4[2]).toString(16)}:${((+v4[3] << 8) | +v4[4]).toString(16)}`;
  const halves = x.split('::');
  if (halves.length > 2) return null;
  const part = (s: string) => (s === '' ? [] : s.split(':').map((h) => (/^[0-9a-f]{1,4}$/.test(h) ? parseInt(h, 16) : NaN)));
  const head = part(halves[0]);
  const tail = halves.length === 2 ? part(halves[1]) : [];
  const groups = halves.length === 2 ? [...head, ...Array(8 - head.length - tail.length).fill(0), ...tail] : head;
  return groups.length === 8 && groups.every((n) => Number.isInteger(n)) ? groups : null;
}
