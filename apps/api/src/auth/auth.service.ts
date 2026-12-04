import { BadRequestException, ConflictException, Inject, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { LoginDto, RegisterDto } from './dto';
import { PasswordService } from './password.service';

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  provider: 'local' | 'google';
}

export const toPublicUser = (u: User): PublicUser => ({
  id: u.id,
  name: u.name,
  email: u.email,
  avatarUrl: u.avatarUrl,
  provider: u.provider === 'GOOGLE' ? 'google' : 'local',
});

@Injectable()
export class AuthService {
  private readonly log = new Logger(AuthService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(JwtService) private readonly jwt: JwtService,
    @Inject(PasswordService) private readonly passwords: PasswordService = new PasswordService(),
  ) {}

  private issue(user: User) {
    return { accessToken: this.jwt.sign({ sub: user.id, email: user.email }), user: toPublicUser(user) };
  }

  async register(dto: RegisterDto) {
    const existing = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (existing) {
      throw new ConflictException(
        existing.passwordHash ? 'An account with this email already exists. Sign in instead.' : 'This email is registered with Google. Use “Continue with Google”.',
      );
    }
    const passwordHash = await this.passwords.hash(dto.password);
    try {
      const user = await this.prisma.user.create({ data: { name: dto.name, email: dto.email, passwordHash, provider: 'LOCAL' } });
      return this.issue(user);
    } catch (err) {
      // Two sign-ups for one address racing past the check above: the unique index decides, and the loser gets the same message.
      if ((err as { code?: string }).code === 'P2002') throw new ConflictException('An account with this email already exists. Sign in instead.');
      throw err;
    }
  }

  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({ where: { email: dto.email } });
    // Unknown email and wrong password give the same message and take the same time (no account enumeration).
    if (!user) {
      await this.passwords.burn(dto.password);
      throw new UnauthorizedException('Incorrect email or password.');
    }
    if (!user.passwordHash) throw new BadRequestException('This account uses Google sign-in. Use “Continue with Google”.');
    const { valid, needsRehash } = await this.passwords.verify(dto.password, user.passwordHash);
    if (!valid) throw new UnauthorizedException('Incorrect email or password.');
    if (needsRehash) await this.upgradePasswordHash(user, dto.password);
    return this.issue(user);
  }

  /**
   * Moves a legacy bcrypt (or out-of-date scrypt) hash to the current format, using the password the user just proved.
   * Never fails the sign-in: the old hash keeps working and the upgrade is retried next time. The write only
   * applies if the stored hash is still the one we verified, so it cannot undo a password change or a Google link
   * (which clears the password) that happened in between. Tokens are untouched, so existing sessions carry on.
   */
  private async upgradePasswordHash(user: User, password: string) {
    try {
      const passwordHash = await this.passwords.hash(password);
      await this.prisma.user.updateMany({ where: { id: user.id, passwordHash: user.passwordHash }, data: { passwordHash } });
    } catch (err) {
      this.log.warn(`Could not upgrade the password hash for user ${user.id}: ${(err as Error).message}`);
    }
  }

  /** Google sign-in: match by Google ID, then link to an existing account with the same email, else create. */
  async findOrCreateGoogleUser(p: { googleId: string; email: string; name: string; avatarUrl: string | null }) {
    if (!p.email) throw new UnauthorizedException('Your Google account has no email address.');
    const email = p.email.toLowerCase();
    const byGoogle = await this.prisma.user.findUnique({ where: { googleId: p.googleId } });
    if (byGoogle) return byGoogle;
    const byEmail = await this.prisma.user.findUnique({ where: { email } });
    if (byEmail) {
      // Email/password sign-up doesn't verify the address, so a password on this account may have been set by
      // someone other than its owner. Google has just proven ownership, so drop it and keep Google as the way in.
      return this.prisma.user.update({
        where: { id: byEmail.id },
        data: { googleId: p.googleId, avatarUrl: byEmail.avatarUrl ?? p.avatarUrl, passwordHash: null, provider: 'GOOGLE' },
      });
    }
    return this.prisma.user.create({ data: { email, name: p.name, googleId: p.googleId, avatarUrl: p.avatarUrl, provider: 'GOOGLE' } });
  }

  tokenFor(user: User) {
    return this.issue(user).accessToken;
  }
}
