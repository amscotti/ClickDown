import type Database from 'bun:sqlite';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EMBEDDED_MIGRATIONS } from './embedded-migrations';

export interface MigrationResult {
  /** Migration files applied in this run. */
  applied: string[];
  /** Migration files skipped (already tracked, or already present on a legacy DB). */
  skipped: string[];
}

function loadMigrationEntries(migrationsDir?: string): Array<{ name: string; sql: string }> {
  const diskDir = migrationsDir ?? join(process.cwd(), 'migrations');
  if (migrationsDir !== undefined || existsSync(diskDir)) {
    if (!existsSync(diskDir)) return [];
    return readdirSync(diskDir)
      .filter((f) => f.endsWith('.sql'))
      .sort()
      .map((name) => ({ name, sql: readFileSync(join(diskDir, name), 'utf-8') }));
  }
  return [...EMBEDDED_MIGRATIONS];
}

/** Newest migration filename, or null when no migrations are available. */
export function latestMigrationFile(migrationsDir?: string): string | null {
  const entries = loadMigrationEntries(migrationsDir);
  return entries.at(-1)?.name ?? null;
}

/**
 * Apply pending SQL migrations to a database, tracking each one in a
 * `schema_migrations` table so the operation is idempotent and safe to re-run.
 *
 * Reads from disk when `migrationsDir` is explicitly supplied or when
 * `./migrations` exists in cwd (dev/repo checkout). Otherwise uses the
 * embedded migrations compiled into the standalone binary.
 */
export function runMigrations(database: Database, migrationsDir?: string): MigrationResult {
  const entries = loadMigrationEntries(migrationsDir);
  const runAll = database.transaction(() => {
    database.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name TEXT PRIMARY KEY,
        checksum TEXT,
        applied_at TEXT DEFAULT CURRENT_TIMESTAMP
      );
    `);

    const migrationColumns = database
      .prepare('PRAGMA table_info(schema_migrations)')
      .all() as Array<{ name: string }>;
    if (!migrationColumns.some((column) => column.name === 'checksum')) {
      database.exec('ALTER TABLE schema_migrations ADD COLUMN checksum TEXT');
    }

    const tracked = new Map(
      (
        database.prepare('SELECT name, checksum FROM schema_migrations').all() as Array<{
          name: string;
          checksum: string | null;
        }>
      ).map((row) => [row.name, row.checksum])
    );

    const migrationResult: MigrationResult = { applied: [], skipped: [] };

    for (const { name: file, sql } of entries) {
      const checksum = new Bun.CryptoHasher('sha256').update(sql).digest('hex');
      const trackedChecksum = tracked.get(file);
      if (tracked.has(file)) {
        if (trackedChecksum && trackedChecksum !== checksum) {
          throw new Error(`Applied migration was modified: ${file}`);
        }
        if (!trackedChecksum) {
          database
            .prepare('UPDATE schema_migrations SET checksum = ? WHERE name = ?')
            .run(checksum, file);
        }
        migrationResult.skipped.push(file);
        continue;
      }

      const legacyColumn =
        file === '010_add_task_archived.sql'
          ? { table: 'tasks', column: 'archived' }
          : file === '014_add_team_invite_token.sql'
            ? { table: 'teams', column: 'invite_token' }
            : null;
      if (legacyColumn) {
        const columns = database
          .prepare(`PRAGMA table_info(${legacyColumn.table})`)
          .all() as Array<{
          name: string;
        }>;
        if (columns.some((column) => column.name === legacyColumn.column)) {
          database
            .prepare('INSERT INTO schema_migrations (name, checksum) VALUES (?, ?)')
            .run(file, checksum);
          migrationResult.skipped.push(file);
          continue;
        }
      }

      database.exec(sql);
      database
        .prepare('INSERT INTO schema_migrations (name, checksum) VALUES (?, ?)')
        .run(file, checksum);
      migrationResult.applied.push(file);
    }

    return migrationResult;
  });

  // Acquire the write lock immediately so concurrent startups serialize cleanly.
  return runAll.immediate();
}
