import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { ProgressModule } from './progress/progress.module';
import { SimulationsModule } from './simulations/simulations.module';
import { PracticeModule } from './practice/practice.module';
import { ResourcesModule } from './resources/resources.module';
import { FeedbackModule } from './feedback/feedback.module';
import { HealthController } from './common/health.controller';
import { DiagnosticsController } from './common/diagnostics.controller';
import { RateLimitModule } from './common/rate-limit.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    RateLimitModule,
    PrismaModule,
    AuthModule,
    UsersModule,
    ProgressModule,
    SimulationsModule,
    PracticeModule,
    ResourcesModule,
    FeedbackModule,
  ],
  controllers: [HealthController, DiagnosticsController],
})
export class AppModule {}
