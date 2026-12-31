import { isIPv6 } from 'node:net';

/** The parts of a request this reads, so a test need not build a whole one. */
interface AddressedRequest {
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
  app?: { get?: (setting: string) => unknown };
}

/**
 * The address a request came from: the visitor's, not the proxy's.
 *
 * Behind a Cloudflare Tunnel every request arrives from the local cloudflared
 * daemon, so `req.ip` is the same for everybody. `CF-Connecting-IP` is set by
 * Cloudflare on every proxied request and overwrites whatever the client sent,
 * so unlike `X-Forwarded-For` it cannot be spoofed from outside.
 *
 * Only trusted when the app is configured to be behind a proxy, since that
 * holds only while Cloudflare is the sole path in. Development publishes this
 * port on the LAN so a phone can reach it, and there a client sets the header
 * itself: read unconditionally, anyone could send a fresh value per request
 * and never hit a limit. `trust proxy` is set in main.ts from TRUST_PROXY, so
 * this follows the same switch rather than inventing a second one.
 */
export function clientAddress(req: AddressedRequest | undefined): string {
  if (req?.app?.get?.('trust proxy')) {
    const cfConnectingIp = req.headers?.['cf-connecting-ip'];
    if (typeof cfConnectingIp === 'string' && cfConnectingIp.trim()) return cfConnectingIp.trim();
  }
  // Direct access — local development, or the LAN.
  const ip = req?.ip;
  return typeof ip === 'string' && ip ? ip : 'unknown';
}

/**
 * Who a signed-out request counts as, for a limit on what one visitor may
 * have going at once.
 *
 * An IPv4 address as it is. Of an IPv6 one only the first half: a phone or a
 * home is given a whole /64 to pick addresses from, and would otherwise be a
 * new visitor each time it picked another.
 */
export function visitorOf(req: AddressedRequest | undefined): string {
  const address = clientAddress(req);
  if (!isIPv6(address)) return address;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return mapped[1];
  // "2001:db8::1" leaves out a run of zeros, which may reach into this half.
  const [before, after] = address.split('::');
  const head = before ? before.split(':') : [];
  const tail = after ? after.split(':') : [];
  const zeros = Array<string>(Math.max(0, 8 - head.length - tail.length)).fill('0');
  const network = [...head, ...zeros, ...tail].slice(0, 4);
  return `${network.map((group) => parseInt(group, 16).toString(16)).join(':')}::/64`;
}
