import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import * as bcrypt from 'bcryptjs';
import { PasswordService } from '../src/auth/password.service';

// ln=12 keeps the suite fast; production default is 15.
const svc = (opts: Record<string, number> = {}) => new PasswordService({ ln: 12, ...opts });

describe('PasswordService (scrypt)', () => {
  it('produces a self-describing hash that fits the VARCHAR(191) column', async () => {
    const hash = await svc().hash('correct horse battery');
    expect(hash).toMatch(/^\$scrypt\$ln=12,r=8,p=1\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+$/);
    expect(hash.length).toBeLessThan(191);
  });

  it('uses a random salt: the same password never hashes the same twice', async () => {
    const s = svc();
    const [a, b] = await Promise.all([s.hash('same-password'), s.hash('same-password')]);
    expect(a).not.toBe(b);
  });

  it('verifies the right password and rejects wrong ones', async () => {
    const s = svc();
    const hash = await s.hash('s3cret-pass');
    expect(await s.verify('s3cret-pass', hash)).toEqual({ valid: true, needsRehash: false });
    expect(await s.verify('S3cret-pass', hash)).toEqual({ valid: false, needsRehash: false });
    expect(await s.verify('', hash)).toEqual({ valid: false, needsRehash: false });
  });

  it('handles unicode and 128-character passwords', async () => {
    const s = svc();
    for (const pw of ['pässwörd-密码-🔑', 'x'.repeat(128)]) {
      const hash = await s.hash(pw);
      expect((await s.verify(pw, hash)).valid).toBe(true);
    }
  });

  it('reads the parameters from the stored hash, and flags weaker ones for an upgrade after a correct login', async () => {
    const old = await svc({ ln: 13 }).hash('hunter2hunter2');
    const current = svc({ ln: 14 });
    expect(await current.verify('hunter2hunter2', old)).toEqual({ valid: true, needsRehash: true });
    // A wrong password against an outdated hash is just invalid: nothing to upgrade.
    expect(await current.verify('wrong-password', old)).toEqual({ valid: false, needsRehash: false });
  });

  it('never throws on malformed, truncated or hostile stored values', async () => {
    const s = svc();
    const good = await s.hash('abcdefgh');
    const bad = [
      '',
      'plaintext',
      '$scrypt$',
      '$scrypt$ln=12,r=8,p=1$$',
      good.slice(0, -10),
      good.replace('ln=12', 'ln=30'), // would demand terabytes
      good.replace('ln=12', 'ln=3'),
      good.replace('r=8', 'r=99'),
      good.replace('p=1', 'p=99'),
      '$2a$10$tooshort',
    ];
    for (const stored of bad) expect(await s.verify('abcdefgh', stored), stored).toEqual({ valid: false, needsRehash: false });
  });

  it('clamps an absurd configured cost into the supported range', () => {
    expect(svc({ ln: 40 }).currentParams.ln).toBe(18);
    expect(svc({ ln: 2 }).currentParams.ln).toBe(12);
  });

  it('burn() does real work and never throws', async () => {
    await expect(svc().burn('whatever-password')).resolves.toBeUndefined();
  });
});

describe('PasswordService (bcrypt compatibility)', () => {
  const legacy = bcrypt.hashSync('old-password-1', 4);

  it.each(['$2a$', '$2b$'])('still verifies existing %s hashes and asks for an upgrade', async (prefix) => {
    const hash = prefix + legacy.slice(4);
    const s = svc();
    expect(await s.verify('old-password-1', hash)).toEqual({ valid: true, needsRehash: true });
    expect(await s.verify('not-the-password', hash)).toEqual({ valid: false, needsRehash: false });
  });
});

describe('PasswordService concurrency guard', () => {
  it('fails fast with 503 when the hashing queue is full, instead of piling up', async () => {
    const s = svc({ concurrency: 1, maxQueue: 1 });
    const results = await Promise.allSettled([s.hash('a'), s.hash('b'), s.hash('c'), s.hash('d')]);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(rejected.length).toBe(2);
    for (const r of rejected) expect((r.reason as { status?: number }).status ?? (r.reason as { getStatus(): number }).getStatus()).toBe(503);
  });

  it('a busy server is reported as busy by verify(), not as a wrong password', async () => {
    const s = svc({ concurrency: 1, maxQueue: 0 });
    const hash = await s.hash('abcdefgh');
    const [first, second] = await Promise.allSettled([s.verify('abcdefgh', hash), s.verify('abcdefgh', hash)]);
    expect(first.status).toBe('fulfilled');
    expect(second.status).toBe('rejected');
  });
});
