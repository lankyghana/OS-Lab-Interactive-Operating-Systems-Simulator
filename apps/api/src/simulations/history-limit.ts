import { envInt } from '../common/env';

/**
 * Server-side simulation history is capped per user. The app only ever shows the newest 500 runs
 * (the dashboard and My Progress read at most that many), so the cap leaves headroom and old rows
 * past it carry no value.
 *
 * To avoid a delete on every insert, history may grow SLACK rows past the cap and is then trimmed
 * back to exactly the cap in one statement. Only the given user's rows are ever touched.
 */
export const HISTORY_LIMIT = () => envInt('SIMULATION_HISTORY_LIMIT', 1000);
export const HISTORY_SLACK = 100;

interface HistoryDb {
  simulationRun: {
    count(args: { where: { userId: string } }): Promise<number>;
    findMany(args: { where: { userId: string }; orderBy: { createdAt: 'desc' }; skip: number; take: number; select: { createdAt: true } }): Promise<Array<{ createdAt: Date }>>;
    deleteMany(args: { where: { userId: string; createdAt: { lt: Date } } }): Promise<{ count: number }>;
  };
}

/** Deletes this user's runs older than their newest `limit`. Returns how many were removed. */
export async function pruneSimulationHistory(db: HistoryDb, userId: string, limit = HISTORY_LIMIT(), slack = HISTORY_SLACK): Promise<number> {
  if ((await db.simulationRun.count({ where: { userId } })) <= limit + slack) return 0;
  // The oldest run we keep is the limit-th newest; everything strictly older goes.
  const [oldestKept] = await db.simulationRun.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, skip: limit - 1, take: 1, select: { createdAt: true } });
  if (!oldestKept) return 0;
  const { count } = await db.simulationRun.deleteMany({ where: { userId, createdAt: { lt: oldestKept.createdAt } } });
  return count;
}
