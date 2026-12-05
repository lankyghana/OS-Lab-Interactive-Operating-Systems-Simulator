import type { NextFunction, Request, Response } from 'express';

/**
 * Headers for a JSON-only API. Nothing it returns is meant to be rendered, framed or cached by a page, so the
 * policy is as tight as it can be.
 *
 * HSTS deliberately has no `includeSubDomains`: other sites on the same domain are not this app's to pin to HTTPS.
 * It is sent only over HTTPS (or in production, where the host terminates TLS in front of this process).
 */
export function securityHeaders(req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  if (req.secure || process.env.NODE_ENV === 'production') res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  next();
}
