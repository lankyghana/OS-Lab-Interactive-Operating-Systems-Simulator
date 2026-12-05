import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtStrategy } from './jwt.strategy';
import { GoogleStrategy } from './google.strategy';
import { PasswordService } from './password.service';
import { AuthRateLimiter } from './auth-rate-limiter';
import { UserExistenceCache } from './user-existence-cache';
import { PrismaService } from '../prisma/prisma.service';
import { requireJwtSecret } from '../common/env';

@Module({
  imports: [
    PassportModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: requireJwtSecret(config.getOrThrow<string>('JWT_SECRET')),
        signOptions: { expiresIn: config.get<string>('JWT_EXPIRES_IN') ?? '7d' },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    JwtStrategy,
    GoogleStrategy,
    PasswordService,
    // These two take tuning values and a clock as defaulted constructor parameters. Left to Nest's
    // automatic injection it would try to resolve `Object`/`Number`/`Function` and refuse to start,
    // so build them explicitly (as the tests do) and let the defaults apply.
    { provide: AuthRateLimiter, useFactory: () => new AuthRateLimiter() },
    { provide: UserExistenceCache, inject: [PrismaService], useFactory: (prisma: PrismaService) => new UserExistenceCache(prisma) },
  ],
  exports: [AuthService, JwtModule, UserExistenceCache],
})
export class AuthModule {}
