import { Controller, Get, Headers, NotFoundException, Req } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';

/**
 * Shows how this server sees the caller's address, to set TRUST_PROXY correctly behind cPanel/Passenger.
 *
 * Off by default and indistinguishable from a missing route (404) unless IP_DIAGNOSTICS_TOKEN is set
 * to a secret of at least 16 characters AND the request presents it in `X-Diagnostics-Token`.
 * It reveals only what the caller's own request already contains. Set the token, check, then remove it.
 */
const MIN_TOKEN = 16;

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

@Controller('diagnostics')
export class DiagnosticsController {
  @Get('client-ip')
  clientIp(@Req() req: Request, @Headers('x-diagnostics-token') presented?: string) {
    const token = process.env.IP_DIAGNOSTICS_TOKEN ?? '';
    if (token.length < MIN_TOKEN || typeof presented !== 'string' || !same(presented, token)) throw new NotFoundException();

    const socketAddress = req.socket?.remoteAddress ?? null;
    const forwardedFor = req.headers['x-forwarded-for'] ?? null;
    const trust = req.app.get('trust proxy');
    const notes: string[] = [];
    if (!req.ip) notes.push('The server cannot determine the client address. Per-IP limits are OFF; per-account limits still apply. If your host forwards the address in X-Forwarded-For, set TRUST_PROXY (e.g. 1).');
    else if (req.ip === socketAddress && !forwardedFor) notes.push('The address comes straight from the connection and no X-Forwarded-For is present. If it is a private/proxy address (127.0.0.1, 10.x, 192.168.x), every visitor looks the same: ask your host how the real address is forwarded.');
    else if (forwardedFor && req.ip === socketAddress) notes.push('X-Forwarded-For is present but not trusted, so the connection address is used. Set TRUST_PROXY to trust your host\'s proxy.');
    else if (forwardedFor) notes.push('X-Forwarded-For is trusted and req.ip comes from it. Check from two different networks that req.ip differs and matches each network\'s public address.');
    if (trust === true) notes.push('TRUST_PROXY=true trusts any X-Forwarded-For value a visitor sends, so per-IP limits can be bypassed by forging it. Use a hop count or address list.');
    return {
      ip: req.ip ?? null,
      socketAddress,
      forwardedFor,
      forwarded: req.headers.forwarded ?? null,
      xRealIp: req.headers['x-real-ip'] ?? null,
      trustProxy: trust,
      notes,
    };
  }
}
