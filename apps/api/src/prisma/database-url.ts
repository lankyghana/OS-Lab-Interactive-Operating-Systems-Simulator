/**
 * Prisma's MySQL pool defaults to (CPU cores * 2 + 1) connections. On shared hosting that can be dozens,
 * while the MySQL account may only be allowed a few (`max_user_connections`). Apply conservative
 * pool defaults unless the operator already chose values in DATABASE_URL.
 *
 * Operates on the string, not on a parsed URL, so credentials are never re-encoded or altered.
 */
export const DEFAULT_CONNECTION_LIMIT = 5;
export const DEFAULT_POOL_TIMEOUT_SECONDS = 20;

export interface PoolSettings {
  connectionLimit: number | null;
  poolTimeout: number | null;
}

const param = (query: string, name: string) => new URLSearchParams(query).get(name);

/** The pool settings in effect for a URL (never includes host or credentials, so it is safe to log). */
export function poolSettings(url: string): PoolSettings {
  const query = url.includes('?') ? url.slice(url.indexOf('?') + 1) : '';
  const num = (name: string) => {
    const v = Number(param(query, name));
    return param(query, name) !== null && Number.isFinite(v) ? v : null;
  };
  return { connectionLimit: num('connection_limit'), poolTimeout: num('pool_timeout') };
}

export function withPoolDefaults(url: string | undefined, env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (!url) return url;
  const query = url.includes('?') ? url.slice(url.indexOf('?') + 1) : '';
  const wanted: string[] = [];
  if (param(query, 'connection_limit') === null) {
    const fromEnv = Number(env.DATABASE_CONNECTION_LIMIT);
    wanted.push(`connection_limit=${Number.isInteger(fromEnv) && fromEnv > 0 ? fromEnv : DEFAULT_CONNECTION_LIMIT}`);
  }
  if (param(query, 'pool_timeout') === null) wanted.push(`pool_timeout=${DEFAULT_POOL_TIMEOUT_SECONDS}`);
  if (wanted.length === 0) return url;
  return `${url}${url.includes('?') ? (url.endsWith('?') || url.endsWith('&') ? '' : '&') : '?'}${wanted.join('&')}`;
}
