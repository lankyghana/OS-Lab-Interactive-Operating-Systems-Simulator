import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import { UnauthorizedException } from '@nestjs/common';
import { AuthService } from '../src/auth/auth.service';
import { GoogleStrategy } from '../src/auth/google.strategy';
import { GoogleAuthGuard } from '../src/auth/google-auth.guard';

const fakePrisma = (rows: { byGoogle?: unknown; byEmail?: unknown } = {}) => {
  const user = {
    findUnique: vi.fn(async ({ where }: { where: Record<string, string> }) => (where.googleId ? rows.byGoogle : rows.byEmail) ?? null),
    update: vi.fn(async ({ data }: { data: object }) => ({ id: 'u1', ...data })),
    create: vi.fn(async ({ data }: { data: object }) => ({ id: 'new', ...data })),
  };
  return { user };
};
const service = (p: ReturnType<typeof fakePrisma>) => new AuthService(p as never, {} as never);
const profile = { googleId: 'g-123', email: 'Ama@Example.com', name: 'Ama', avatarUrl: null };

describe('AuthService.findOrCreateGoogleUser', () => {
  it('creates a new Google account, lower-casing the email', async () => {
    const p = fakePrisma();
    await service(p).findOrCreateGoogleUser(profile);
    expect(p.user.create).toHaveBeenCalledWith({ data: { email: 'ama@example.com', name: 'Ama', googleId: 'g-123', avatarUrl: null, provider: 'GOOGLE' } });
  });

  it('returns the existing account for a known Google id without writing', async () => {
    const existing = { id: 'u1', googleId: 'g-123' };
    const p = fakePrisma({ byGoogle: existing });
    expect(await service(p).findOrCreateGoogleUser(profile)).toBe(existing);
    expect(p.user.update).not.toHaveBeenCalled();
    expect(p.user.create).not.toHaveBeenCalled();
  });

  it('links to an existing account by email and removes its unverified password', async () => {
    const p = fakePrisma({ byEmail: { id: 'u1', email: 'ama@example.com', passwordHash: 'attacker-chosen-hash', avatarUrl: null } });
    await service(p).findOrCreateGoogleUser(profile);
    const arg = p.user.update.mock.calls[0][0] as { where: { id: string }; data: Record<string, unknown> };
    expect(arg.where.id).toBe('u1');
    expect(arg.data).toMatchObject({ googleId: 'g-123', passwordHash: null, provider: 'GOOGLE' });
  });

  it('refuses a profile without an email', async () => {
    await expect(service(fakePrisma()).findOrCreateGoogleUser({ ...profile, email: '' })).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('GoogleStrategy.validate', () => {
  const config = { get: (k: string) => ({ GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret' })[k] };
  const make = () => {
    const auth = { findOrCreateGoogleUser: vi.fn(async (x: unknown) => x) };
    return { auth, strategy: new GoogleStrategy(config as never, auth as never) };
  };
  const google = (emails: { value: string; verified?: boolean }[]) => ({ id: 'g-1', displayName: 'Ama Mensah', emails, photos: [{ value: 'http://img' }] }) as never;

  it('uses the verified email', async () => {
    const { auth, strategy } = make();
    await strategy.validate('', '', google([{ value: 'ama@example.com', verified: true }]));
    expect(auth.findOrCreateGoogleUser).toHaveBeenCalledWith({ googleId: 'g-1', email: 'ama@example.com', name: 'Ama Mensah', avatarUrl: 'http://img' });
  });

  it('rejects an unverified email instead of falling back to it', async () => {
    const { auth, strategy } = make();
    await expect(strategy.validate('', '', google([{ value: 'ama@example.com', verified: false }]))).rejects.toBeInstanceOf(UnauthorizedException);
    expect(auth.findOrCreateGoogleUser).not.toHaveBeenCalled();
  });
});

describe('GoogleAuthGuard', () => {
  const ctx = () => {
    const redirect = vi.fn();
    return { redirect, context: { switchToHttp: () => ({ getResponse: () => ({ redirect }) }) } as never };
  };
  const guard = (env: Record<string, string>) => new GoogleAuthGuard({ get: (k: string) => env[k] } as never);

  it('sends the browser back to the app when Google is not configured', () => {
    const { redirect, context } = ctx();
    expect(guard({ WEB_URL: 'https://app.example.com,https://other.example.com' }).canActivate(context)).toBe(false);
    expect(redirect).toHaveBeenCalledWith('https://app.example.com/auth/callback?error=unavailable');
  });

  it('never throws on a failed login: a missing user becomes null', () => {
    const g = guard({});
    expect(g.handleRequest(new Error('boom'), false)).toBeNull();
    expect(g.handleRequest(null, false)).toBeNull();
    const u = { id: 'u1' };
    expect(g.handleRequest(null, u)).toBe(u);
  });
});
