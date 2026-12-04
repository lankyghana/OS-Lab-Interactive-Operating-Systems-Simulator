import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { poolSettings, withPoolDefaults } from './database-url';

/**
 * The one PrismaClient for the whole app (PrismaModule is global and provides it once), so every
 * request shares a single, bounded connection pool. See docs/DEPLOY-CPANEL.md for sizing it.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(PrismaService.name);

  constructor() {
    super({ datasourceUrl: withPoolDefaults(process.env.DATABASE_URL) });
  }

  async onModuleInit() {
    const { connectionLimit, poolTimeout } = poolSettings(withPoolDefaults(process.env.DATABASE_URL) ?? '');
    this.log.log(`Database pool: connection_limit=${connectionLimit ?? 'prisma default'}, pool_timeout=${poolTimeout ?? 'prisma default'}s`);
    await this.$connect();
  }

  /** Returns the pool's connections to MySQL on shutdown (Passenger restart, deploy, SIGTERM). */
  async onModuleDestroy() {
    await this.$disconnect();
  }
}
