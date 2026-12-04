import { Controller, Delete, Get, HttpCode, Inject, Module, Param, Post, Put, UseGuards, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';

const SLUG = /^[a-z0-9-]{1,60}$/;
const FAV = /^[a-z]+:[A-Z_]{1,20}$/;

@Controller()
@UseGuards(JwtAuthGuard)
export class ProgressController {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /**
   * Everything the dashboard and My Progress page need, in the client's ProgressState shape.
   * Each query selects only the columns the response uses: in particular it never loads the
   * (potentially large) `answers` JSON of exercise attempts, and never the row ids or userId.
   * The row caps match what the client keeps locally (500 / 500 / 200).
   */
  @Get('progress')
  async summary(@CurrentUser() u: AuthUser) {
    const where = { userId: u.id };
    const newest = { createdAt: 'desc' } as const;
    const [simulations, exercises, quizzes, topics, favourites, marks] = await Promise.all([
      this.prisma.simulationRun.findMany({ where, orderBy: newest, take: 500, select: { module: true, algorithm: true, mode: true, summary: true, createdAt: true } }),
      this.prisma.exerciseAttempt.findMany({ where, orderBy: newest, take: 500, select: { kind: true, difficulty: true, seed: true, score: true, createdAt: true } }),
      this.prisma.quizAttempt.findMany({ where, orderBy: newest, take: 200, select: { module: true, score: true, total: true, createdAt: true } }),
      this.prisma.topicProgress.findMany({ where, select: { slug: true } }),
      this.prisma.favourite.findMany({ where, orderBy: { createdAt: 'asc' }, select: { key: true } }),
      this.prisma.resourceMark.findMany({ where, select: { resourceId: true, saved: true, completed: true } }),
    ]);
    return {
      simulations: simulations.map((r) => ({ module: r.module, algorithm: r.algorithm, mode: r.mode, summary: r.summary ?? undefined, at: r.createdAt.toISOString() })),
      exercises: exercises.map((e) => ({ id: `${e.kind}-${e.difficulty}-${e.seed}`, kind: e.kind, difficulty: e.difficulty, score: e.score, at: e.createdAt.toISOString() })),
      quizzes: quizzes.map((q) => ({ module: q.module, score: q.score, total: q.total, at: q.createdAt.toISOString() })),
      topicsRead: topics.map((t) => t.slug),
      favourites: favourites.map((f) => f.key),
      savedResources: marks.filter((m) => m.saved).map((m) => m.resourceId),
      completedResources: marks.filter((m) => m.completed).map((m) => m.resourceId),
    };
  }

  @Post('progress/topics/:slug')
  @HttpCode(204)
  async markRead(@CurrentUser() u: AuthUser, @Param('slug') slug: string) {
    if (!SLUG.test(slug)) throw new BadRequestException('Invalid topic.');
    await this.prisma.topicProgress.upsert({ where: { userId_slug: { userId: u.id, slug } }, create: { userId: u.id, slug }, update: {} });
  }

  @Put('favourites/:key')
  @HttpCode(204)
  async addFavourite(@CurrentUser() u: AuthUser, @Param('key') key: string) {
    if (!FAV.test(key)) throw new BadRequestException('Invalid favourite.');
    await this.prisma.favourite.upsert({ where: { userId_key: { userId: u.id, key } }, create: { userId: u.id, key }, update: {} });
  }

  @Delete('favourites/:key')
  @HttpCode(204)
  async removeFavourite(@CurrentUser() u: AuthUser, @Param('key') key: string) {
    await this.prisma.favourite.deleteMany({ where: { userId: u.id, key } });
  }
}

@Module({ controllers: [ProgressController] })
export class ProgressModule {}
