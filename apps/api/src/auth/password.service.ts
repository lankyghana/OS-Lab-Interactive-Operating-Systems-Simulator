import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import { AsyncLimiter } from '../common/async-limiter';
import { envInt } from '../common/env';

/**
 * Password hashing for new and upgraded accounts uses scrypt through Node's asynchronous
 * `crypto.scrypt`, which runs on libuv's thread pool and never blocks the event loop
 * (the bcryptjs it replaces is pure JavaScript and froze the whole API for ~250 ms per login).
 *
 * Stored format (PHC-style, 88-90 characters, fits the existing VARCHAR(191) column):
 *     $scrypt$ln=15,r=8,p=1$<salt, base64>$<key, base64>
 * The parameters travel with every hash, so they can be raised later and old hashes are
 * recognised and re-hashed on their owner's next sign-in.
 *
 * Existing bcrypt hashes ($2a$/$2b$/$2y$) still verify and are flagged for upgrade.
 */

export interface ScryptParams {
  ln: number;
  r: number;
  p: number;
}

const KEY_LENGTH = 32;
const SALT_LENGTH = 16;
const SCRYPT_RE = /^\$scrypt\$ln=(\d{1,2}),r=(\d{1,2}),p=(\d{1,2})\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;
const BCRYPT_RE = /^\$2[abxy]\$\d{2}\$.{53}$/;
// Bounds on what a stored hash may ask of the server: a corrupted row must not be able to demand gigabytes.
const LN_MIN = 12;
const LN_MAX = 18;

const scrypt = (password: string, salt: Buffer, keylen: number, options: ScryptOptions) =>
  new Promise<Buffer>((resolve, reject) => scryptCb(password, salt, keylen, options, (err, key) => (err ? reject(err) : resolve(key))));

export interface VerifyResult {
  valid: boolean;
  /** True when the password was right but the stored hash is legacy bcrypt or uses outdated parameters. */
  needsRehash: boolean;
}

@Injectable()
export class PasswordService {
  private readonly log = new Logger(PasswordService.name);
  private readonly params: ScryptParams;
  private readonly limiter: AsyncLimiter;
  private dummy?: Promise<string>;

  constructor(@Optional() @Inject('PASSWORD_OPTIONS') options?: Partial<ScryptParams & { concurrency: number; maxQueue: number }>) {
    const ln = options?.ln ?? envInt('PASSWORD_SCRYPT_LOG_N', 15);
    this.params = { ln: Math.min(LN_MAX, Math.max(LN_MIN, ln)), r: options?.r ?? 8, p: options?.p ?? 1 };
    // Default thread pool is 4 and also serves DNS and file I/O, so leave headroom.
    this.limiter = new AsyncLimiter(options?.concurrency ?? envInt('PASSWORD_HASH_CONCURRENCY', 2), options?.maxQueue ?? envInt('PASSWORD_HASH_MAX_QUEUE', 400));
  }

  get currentParams(): ScryptParams {
    return { ...this.params };
  }

  private options({ ln, r, p }: ScryptParams): ScryptOptions {
    const N = 2 ** ln;
    return { N, r, p, maxmem: 256 * N * r };
  }

  /** Hash a new password with a fresh random salt. */
  hash(password: string): Promise<string> {
    return this.limiter.run(async () => {
      const salt = randomBytes(SALT_LENGTH);
      const key = await scrypt(password, salt, KEY_LENGTH, this.options(this.params));
      const { ln, r, p } = this.params;
      return `$scrypt$ln=${ln},r=${r},p=${p}$${salt.toString('base64').replace(/=+$/, '')}$${key.toString('base64').replace(/=+$/, '')}`;
    });
  }

  /** Check a password against a stored hash of any supported format. Never throws: bad input is just "not valid". */
  async verify(password: string, stored: string): Promise<VerifyResult> {
    try {
      if (BCRYPT_RE.test(stored)) {
        const valid = await this.limiter.run(() => bcrypt.compare(password, stored));
        return { valid, needsRehash: valid };
      }
      const m = SCRYPT_RE.exec(stored);
      if (!m) return { valid: false, needsRehash: false };
      const stale = { ln: Number(m[1]), r: Number(m[2]), p: Number(m[3]) };
      if (stale.ln < LN_MIN || stale.ln > LN_MAX || stale.r < 1 || stale.r > 16 || stale.p < 1 || stale.p > 4) return { valid: false, needsRehash: false };
      const salt = Buffer.from(m[4], 'base64');
      const expected = Buffer.from(m[5], 'base64');
      if (expected.length !== KEY_LENGTH || salt.length < 8) return { valid: false, needsRehash: false };
      const actual = await this.limiter.run(() => scrypt(password, salt, expected.length, this.options(stale)));
      const valid = timingSafeEqual(actual, expected);
      const current = this.params;
      return { valid, needsRehash: valid && (stale.ln !== current.ln || stale.r !== current.r || stale.p !== current.p) };
    } catch (err) {
      // A busy server must still say "busy" (503), not "wrong password".
      if ((err as { status?: number }).status === 503) throw err;
      this.log.warn(`Password verification failed to run: ${(err as Error).message}`);
      return { valid: false, needsRehash: false };
    }
  }

  /**
   * Spends the same effort as a real check, so "no such account" takes as long as "wrong password"
   * and response time does not reveal which email addresses are registered.
   */
  async burn(password: string): Promise<void> {
    this.dummy ??= this.hash(randomBytes(16).toString('hex'));
    await this.verify(password, await this.dummy);
  }
}
