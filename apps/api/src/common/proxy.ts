/**
 * Which reverse proxies Express may believe about the visitor's address (`X-Forwarded-For`).
 *
 * Trusting too much lets any visitor forge their IP and dodge per-IP limits; trusting too little
 * makes every visitor look like the proxy. So the default trusts only private/loopback peers,
 * and the operator opts into more with TRUST_PROXY after checking /diagnostics/client-ip
 * (see docs/DEPLOY-CPANEL.md).
 *
 *   unset            loopback, link-local and private ranges
 *   false            trust no proxy: use the socket address
 *   2                trust the nearest 2 proxy hops
 *   loopback         Express keywords and/or CIDRs, comma separated: "loopback, 10.0.0.0/8"
 *   true             trust everything. Never use this unless the app is unreachable except via a proxy
 *                    that overwrites X-Forwarded-For.
 */
export type TrustProxy = boolean | number | string[];

export const DEFAULT_TRUST_PROXY: string[] = ['loopback', 'linklocal', 'uniquelocal'];

export function parseTrustProxy(raw: string | undefined): TrustProxy {
  const value = raw?.trim();
  if (!value) return DEFAULT_TRUST_PROXY;
  if (value.toLowerCase() === 'false') return false;
  if (value.toLowerCase() === 'true') return true;
  if (/^\d+$/.test(value)) return Number(value);
  return value.split(',').map((s) => s.trim()).filter(Boolean);
}
