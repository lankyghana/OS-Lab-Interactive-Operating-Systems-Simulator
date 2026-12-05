import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';

export const OAUTH_STATE_COOKIE = 'os_oauth_state';
const MAX_AGE_SECONDS = 10 * 60;
/** Covers both /auth/google (where the cookie is set) and /auth/google/callback (where it is checked). */
const COOKIE_PATH = '/auth/google';

/** Value of one cookie from a raw `Cookie` header, or undefined. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

const sameValue = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * OAuth `state` for Google sign-in without server-side sessions (the API has none).
 *
 * Starting the flow sets a random value in a short-lived HttpOnly cookie and sends the same value to Google as
 * `state`; the callback only succeeds if Google hands back what this browser's cookie holds. A link or page that
 * makes a victim's browser finish someone else's sign-in carries a `state` the victim's browser never stored, so
 * it is refused. That closes "login CSRF", where a victim is silently signed in as the attacker.
 *
 * `SameSite=Lax` still sends the cookie on the top-level redirect back from Google, which is all this needs.
 * It implements the small store interface passport-oauth2 calls (`store`, `verify`).
 */
export class CookieStateStore {
  constructor(private readonly production = process.env.NODE_ENV === 'production') {}

  store(req: Request, callback: (err: Error | null, state?: string) => void) {
    const nonce = randomBytes(24).toString('base64url');
    req.res?.cookie(OAUTH_STATE_COOKIE, nonce, {
      httpOnly: true,
      secure: this.production || req.secure,
      sameSite: 'lax',
      path: COOKIE_PATH,
      maxAge: MAX_AGE_SECONDS * 1000,
    });
    callback(null, nonce);
  }

  verify(req: Request, providedState: string, callback: (err: Error | null, ok?: boolean, info?: { message: string }) => void) {
    const expected = readCookie(req.headers.cookie, OAUTH_STATE_COOKIE);
    // One use only: whatever the outcome, the next attempt starts a new flow.
    req.res?.clearCookie(OAUTH_STATE_COOKIE, { path: COOKIE_PATH });
    if (!expected || !providedState || typeof providedState !== 'string' || !sameValue(expected, providedState)) {
      return callback(null, false, { message: 'Invalid or expired sign-in request. Please try again.' });
    }
    callback(null, true);
  }
}
