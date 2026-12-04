import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import * as bcrypt from 'bcryptjs';
import { AuthService } from '../src/auth/auth.service';
import { PasswordService } from '../src/auth/password.service';

const passwords = new PasswordService({ ln: 12 });
const jwt = { sign: vi.fn(() => 'signed.jwt.token') };

const fakePrisma = (row: Record<string, unknown> | null, opts: { updateFails?: boolean; createCode?: string } = {}) => ({
  user: {
    findUnique: vi.fn(async () => row),
    updateMany: vi.fn(async () => {
      if (opts.updateFails) throw new Error('db down');
      return { count: 1 };
    }),
    create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
      if (opts.createCode) throw Object.assign(new Error('dup'), { code: opts.createCode });
      return { id: 'new-user', avatarUrl: null, ...data };
    }),
  },
});
const make = (p: ReturnType<typeof fakePrisma>) => new AuthService(p as never, jwt as never, passwords);
const baseUser = { id: 'u1', name: 'Ama', email: 'ama@example.com', avatarUrl: null, provider: 'LOCAL' };

describe('AuthService.register', () => {
  it('stores a scrypt hash, never the password, and returns a session', async () => {
    const p = fakePrisma(null);
    const res = await make(p).register({ name: 'Ama', email: 'ama@example.com', password: 'longenough1' });
    const data = p.user.create.mock.calls[0][0].data as { passwordHash: string };
    expect(data.passwordHash).toMatch(/^\$scrypt\$/);
    expect(JSON.stringify(p.user.create.mock.calls)).not.toContain('longenough1');
    expect(res.accessToken).toBe('signed.jwt.token');
    expect(res.user).not.toHaveProperty('passwordHash');
  });
  it('409 when the email exists; a lost sign-up race (P2002) gets the same answer', async () => {
    await expect(make(fakePrisma({ ...baseUser, passwordHash: 'x' })).register({ name: 'A', email: 'ama@example.com', password: 'longenough1' })).rejects.toMatchObject({ status: 409 });
    await expect(make(fakePrisma(null, { createCode: 'P2002' })).register({ name: 'A', email: 'ama@example.com', password: 'longenough1' })).rejects.toMatchObject({ status: 409 });
  });
  it('other database errors are not disguised as 409', async () => {
    await expect(make(fakePrisma(null, { createCode: 'P1001' })).register({ name: 'A', email: 'a@example.com', password: 'longenough1' })).rejects.toMatchObject({ code: 'P1001' });
  });
});

describe('AuthService.login', () => {
  it('signs in a scrypt user without rewriting the hash', async () => {
    const passwordHash = await passwords.hash('right-password');
    const p = fakePrisma({ ...baseUser, passwordHash });
    const res = await make(p).login({ email: 'ama@example.com', password: 'right-password' });
    expect(res.accessToken).toBe('signed.jwt.token');
    expect(p.user.updateMany).not.toHaveBeenCalled();
  });

  it('signs in a legacy bcrypt user and upgrades the hash to scrypt in the same request', async () => {
    const passwordHash = bcrypt.hashSync('right-password', 4);
    const p = fakePrisma({ ...baseUser, passwordHash });
    const res = await make(p).login({ email: 'ama@example.com', password: 'right-password' });
    expect(res.accessToken).toBe('signed.jwt.token'); // the session is issued as normal
    expect(p.user.updateMany).toHaveBeenCalledTimes(1);
    const arg = p.user.updateMany.mock.calls[0][0] as { where: Record<string, unknown>; data: { passwordHash: string } };
    expect(arg.data.passwordHash).toMatch(/^\$scrypt\$/);
    // Compare-and-swap: only replaces the exact hash that was verified, so a concurrent password change or Google link is never undone.
    expect(arg.where).toEqual({ id: 'u1', passwordHash });
    // The upgraded hash accepts the same password afterwards.
    expect(await passwords.verify('right-password', arg.data.passwordHash)).toEqual({ valid: true, needsRehash: false });
  });

  it('does not upgrade (or touch anything) after a wrong password', async () => {
    const p = fakePrisma({ ...baseUser, passwordHash: bcrypt.hashSync('right-password', 4) });
    await expect(make(p).login({ email: 'ama@example.com', password: 'wrong-password' })).rejects.toMatchObject({ status: 401 });
    expect(p.user.updateMany).not.toHaveBeenCalled();
  });

  it('a failed upgrade write never fails the sign-in', async () => {
    const p = fakePrisma({ ...baseUser, passwordHash: bcrypt.hashSync('right-password', 4) }, { updateFails: true });
    await expect(make(p).login({ email: 'ama@example.com', password: 'right-password' })).resolves.toMatchObject({ accessToken: 'signed.jwt.token' });
  });

  it('unknown email: same 401 message as a wrong password, and still spends hashing time', async () => {
    const burn = vi.spyOn(passwords, 'burn');
    const unknown = make(fakePrisma(null));
    const err = await unknown.login({ email: 'nobody@example.com', password: 'whatever-pass' }).catch((e) => e);
    expect(burn).toHaveBeenCalledTimes(1);
    const wrong = await make(fakePrisma({ ...baseUser, passwordHash: await passwords.hash('right-password') })).login({ email: 'ama@example.com', password: 'nope-nope-nope' }).catch((e) => e);
    expect(err.status).toBe(401);
    expect(err.message).toBe(wrong.message);
    burn.mockRestore();
  });

  it('a Google-only account gets a helpful 400, not a hash comparison', async () => {
    await expect(make(fakePrisma({ ...baseUser, passwordHash: null, provider: 'GOOGLE' })).login({ email: 'ama@example.com', password: 'anything-here' })).rejects.toMatchObject({ status: 400 });
  });

  it('a corrupted stored hash is an ordinary failed login, not a 500', async () => {
    await expect(make(fakePrisma({ ...baseUser, passwordHash: '$scrypt$garbage' })).login({ email: 'ama@example.com', password: 'anything-here' })).rejects.toMatchObject({ status: 401 });
  });
});
