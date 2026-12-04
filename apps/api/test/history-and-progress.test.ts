import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import { pruneSimulationHistory } from '../src/simulations/history-limit';
import { ProgressController } from '../src/progress/progress.module';

/** An in-memory simulationRun table that honours the exact queries the pruner issues. */
const table = (rows: Array<{ userId: string; createdAt: Date }>) => ({
  rows,
  simulationRun: {
    count: vi.fn(async ({ where }: { where: { userId: string } }) => rows.filter((r) => r.userId === where.userId).length),
    findMany: vi.fn(async ({ where, skip, take }: { where: { userId: string }; skip: number; take: number }) =>
      rows.filter((r) => r.userId === where.userId).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(skip, skip + take)),
    deleteMany: vi.fn(async ({ where }: { where: { userId: string; createdAt: { lt: Date } } }) => {
      const keep = rows.filter((r) => !(r.userId === where.userId && r.createdAt < where.createdAt.lt));
      const count = rows.length - keep.length;
      rows.splice(0, rows.length, ...keep);
      return { count };
    }),
  },
});
const seed = (userId: string, n: number) => Array.from({ length: n }, (_, i) => ({ userId, createdAt: new Date(1_700_000_000_000 + i * 1000) }));

describe('pruneSimulationHistory', () => {
  it('keeps the newest `limit` rows of a user over limit+slack and deletes the rest', async () => {
    const db = table(seed('a', 130));
    expect(await pruneSimulationHistory(db, 'a', 100, 10)).toBe(30);
    const mine = db.rows.filter((r) => r.userId === 'a');
    expect(mine).toHaveLength(100);
    expect(Math.min(...mine.map((r) => r.createdAt.getTime()))).toBe(1_700_000_000_000 + 30 * 1000); // the 30 oldest are gone
    expect(Math.max(...mine.map((r) => r.createdAt.getTime()))).toBe(1_700_000_000_000 + 129 * 1000); // newest preserved
  });
  it('never touches another user', async () => {
    const db = table([...seed('a', 130), ...seed('b', 500)]);
    await pruneSimulationHistory(db, 'a', 100, 10);
    expect(db.rows.filter((r) => r.userId === 'b')).toHaveLength(500);
    for (const call of db.simulationRun.deleteMany.mock.calls) expect(call[0].where.userId).toBe('a');
  });
  it('does nothing (and deletes nothing) within the cap plus slack', async () => {
    const db = table(seed('a', 110));
    expect(await pruneSimulationHistory(db, 'a', 100, 10)).toBe(0);
    expect(db.simulationRun.deleteMany).not.toHaveBeenCalled();
    expect(db.rows).toHaveLength(110);
  });
  it('is idempotent', async () => {
    const db = table(seed('a', 130));
    await pruneSimulationHistory(db, 'a', 100, 10);
    expect(await pruneSimulationHistory(db, 'a', 100, 10)).toBe(0);
  });
});

describe('GET /progress summary', () => {
  const now = new Date('2026-01-02T03:04:05.000Z');
  const mk = () => {
    const find = (rows: unknown[]) => vi.fn(async () => rows);
    return {
      simulationRun: { findMany: find([{ module: 'cpu', algorithm: 'FCFS', mode: 'visual', summary: null, createdAt: now }]) },
      exerciseAttempt: { findMany: find([{ kind: 'cpu', difficulty: 'easy', seed: 7, score: 3, createdAt: now }]) },
      quizAttempt: { findMany: find([{ module: 'cpu', score: 4, total: 5, createdAt: now }]) },
      topicProgress: { findMany: find([{ slug: 'process' }]) },
      favourite: { findMany: find([{ key: 'cpu:FCFS' }]) },
      resourceMark: { findMany: find([{ resourceId: 'r1', saved: true, completed: false }, { resourceId: 'r2', saved: false, completed: true }]) },
    };
  };

  it('returns the exact shape the client expects', async () => {
    const res = await new ProgressController(mk() as never).summary({ id: 'u1', email: 'a@x.com' });
    expect(res).toEqual({
      simulations: [{ module: 'cpu', algorithm: 'FCFS', mode: 'visual', summary: undefined, at: now.toISOString() }],
      exercises: [{ id: 'cpu-easy-7', kind: 'cpu', difficulty: 'easy', score: 3, at: now.toISOString() }],
      quizzes: [{ module: 'cpu', score: 4, total: 5, at: now.toISOString() }],
      topicsRead: ['process'],
      favourites: ['cpu:FCFS'],
      savedResources: ['r1'],
      completedResources: ['r2'],
    });
  });

  it('scopes every query to the caller, selects only needed columns (never answers), and caps rows', async () => {
    const p = mk();
    await new ProgressController(p as never).summary({ id: 'u1', email: 'a@x.com' });
    for (const model of Object.values(p)) {
      const arg = model.findMany.mock.calls[0][0] as { where: unknown; select: Record<string, boolean> };
      expect(arg.where).toEqual({ userId: 'u1' });
      expect(arg.select).toBeDefined();
      expect(arg.select).not.toHaveProperty('answers');
      expect(arg.select).not.toHaveProperty('userId');
    }
    expect((p.simulationRun.findMany.mock.calls[0][0] as { take: number }).take).toBe(500);
    expect((p.exerciseAttempt.findMany.mock.calls[0][0] as { take: number }).take).toBe(500);
    expect((p.quizAttempt.findMany.mock.calls[0][0] as { take: number }).take).toBe(200);
  });
});
