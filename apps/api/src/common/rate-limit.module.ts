import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { AuthModule } from '../auth/auth.module';
import { AppThrottlerGuard, throttlerOptions } from './app-throttler.guard';
import { RetryAfterFilter } from './rate-limit.exception';

/** General API limits (per account when signed in, per IP otherwise) and the `Retry-After` header on 429/503. */
@Module({
  // forRootAsync: read the environment when the app starts, after ConfigModule has loaded any .env file.
  imports: [ThrottlerModule.forRootAsync({ useFactory: () => throttlerOptions() }), AuthModule],
  providers: [
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
    { provide: APP_FILTER, useClass: RetryAfterFilter },
  ],
})
export class RateLimitModule {}
