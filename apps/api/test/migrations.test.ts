import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..', 'prisma');
const schema = readFileSync(join(root, 'schema.prisma'), 'utf8');
const migrations = readdirSync(join(root, 'migrations'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
const sql = (name: string) => readFileSync(join(root, 'migrations', name, 'migration.sql'), 'utf8');

describe('database migrations', () => {
  it('every migration directory has a migration.sql and the provider is mysql', () => {
    for (const m of migrations) expect(existsSync(join(root, 'migrations', m, 'migration.sql')), m).toBe(true);
    expect(readFileSync(join(root, 'migrations', 'migration_lock.toml'), 'utf8')).toMatch(/provider = "mysql"/);
  });

  it('the quiz-attempt index migration is additive only (safe on a live database with existing rows)', () => {
    const name = migrations.find((m) => m.endsWith('quiz_attempt_recent_index'))!;
    expect(name).toBeDefined();
    const statements = sql(name).split('\n').filter((l) => !l.trim().startsWith('--') && l.trim()).join(' ');
    expect(statements).toMatch(/^CREATE INDEX `QuizAttempt_userId_createdAt_idx` ON `QuizAttempt`\(`userId`, `createdAt` DESC\);$/);
    expect(statements).not.toMatch(/DROP|DELETE|TRUNCATE|MODIFY|RENAME|NOT NULL/i);
    expect(schema).toMatch(/model QuizAttempt \{[\s\S]*?@@index\(\[userId, createdAt\(sort: Desc\)\]\)[\s\S]*?\}/);
  });

  it('the scrypt upgrade needs no schema change: the existing nullable passwordHash column holds both formats', () => {
    expect(schema).toMatch(/passwordHash\s+String\?/);
    expect(schema).not.toMatch(/passwordHash\s+String\??\s+@db\.(Char|VarChar)\((\d|[1-9]\d)\)/); // not narrowed below 100
  });
});
