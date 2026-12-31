import { clientAddress, visitorOf } from './client-address';

const from = (ip: string | undefined, cf?: string, trusted = true) => ({
  ip,
  headers: cf === undefined ? {} : { 'cf-connecting-ip': cf },
  app: { get: () => (trusted ? 1 : undefined) },
});

describe('clientAddress', () => {
  it('is the visitor Cloudflare names, behind it', () => {
    expect(clientAddress(from('172.18.0.5', ' 203.0.113.7 '))).toBe('203.0.113.7');
  });

  it('ignores that header when nothing in front would have set it', () => {
    expect(clientAddress(from('192.168.1.20', '203.0.113.7', false))).toBe('192.168.1.20');
  });

  it('falls back to the connection’s own address', () => {
    expect(clientAddress(from('172.18.0.5'))).toBe('172.18.0.5');
    expect(clientAddress(from(undefined))).toBe('unknown');
  });
});

describe('visitorOf', () => {
  const visitor = (address: string) => visitorOf(from(undefined, address));

  it('is an IPv4 address as it stands', () => {
    expect(visitor('203.0.113.7')).toBe('203.0.113.7');
    expect(visitor('::ffff:203.0.113.7')).toBe('203.0.113.7');
  });

  it('is one visitor for every address of an IPv6 connection', () => {
    // A phone or a home is given the whole /64 and may use any of it.
    const one = visitor('2001:4456:abcd:0012:8a2e:0370:7334:0001');
    expect(visitor('2001:4456:abcd:12::9')).toBe(one);
    expect(visitor('2001:4456:ABCD:12:ffff:ffff:ffff:ffff')).toBe(one);
    expect(visitor('2001:4456:abcd:13::9')).not.toBe(one);
  });

  it('reads a shortened address', () => {
    expect(visitor('2001:db8::1')).toBe(visitor('2001:db8:0:0:5::1'));
    expect(visitor('::1')).toBe('0:0:0:0::/64');
  });
});
