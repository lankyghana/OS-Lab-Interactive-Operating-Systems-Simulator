import { describe, expect, it } from 'vitest';
import { DEFAULT_TRUST_PROXY, parseTrustProxy } from '../src/common/proxy';

describe('parseTrustProxy', () => {
  it('defaults to private/loopback proxies only, never to "trust everything"', () => {
    for (const v of [undefined, '', '   ']) expect(parseTrustProxy(v)).toEqual(DEFAULT_TRUST_PROXY);
    expect(DEFAULT_TRUST_PROXY).toEqual(['loopback', 'linklocal', 'uniquelocal']);
  });
  it('understands false, true, hop counts and address lists', () => {
    expect(parseTrustProxy('false')).toBe(false);
    expect(parseTrustProxy('FALSE')).toBe(false);
    expect(parseTrustProxy('true')).toBe(true);
    expect(parseTrustProxy('2')).toBe(2);
    expect(parseTrustProxy('loopback, 10.0.0.0/8 ,')).toEqual(['loopback', '10.0.0.0/8']);
  });
});
