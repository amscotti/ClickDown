import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EMBEDDED_PUBLIC_ASSETS } from '../../src/config/embedded-assets';
import { EMBEDDED_MIGRATIONS } from '../../src/config/embedded-migrations';
import { runMigrations } from '../../src/config/migrations';

describe('Embedded single-binary assets & migrations', () => {
  test('EMBEDDED_MIGRATIONS matches every SQL file in migrations/ in order', () => {
    const dir = join(process.cwd(), 'migrations');
    const diskFiles = readdirSync(dir)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    expect(EMBEDDED_MIGRATIONS.map((m) => m.name)).toEqual(diskFiles);
    for (const entry of EMBEDDED_MIGRATIONS) {
      const diskSql = readFileSync(join(dir, entry.name), 'utf-8');
      expect(entry.sql).toBe(diskSql);
    }
  });

  test('EMBEDDED_PUBLIC_ASSETS registers every file under public/', () => {
    const publicDir = join(process.cwd(), 'public');
    const expectedPaths = ['/favicon.svg'];
    for (const subdir of ['css', 'js']) {
      for (const file of readdirSync(join(publicDir, subdir))) {
        expectedPaths.push(`/${subdir}/${file}`);
      }
    }
    for (const urlPath of expectedPaths.sort()) {
      expect(EMBEDDED_PUBLIC_ASSETS[urlPath]).toBeDefined();
    }
  });

  test('runMigrations applies all embedded migrations cleanly when cwd has no migrations/', () => {
    const origCwd = process.cwd();
    const db = new Database(':memory:');
    db.exec('PRAGMA foreign_keys = ON');
    try {
      process.chdir('/tmp');
      const res = runMigrations(db);
      expect(res.applied.length).toBe(EMBEDDED_MIGRATIONS.length);
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as Array<{ name: string }>;
      const names = tables.map((t) => t.name);
      expect(names).toContain('users');
      expect(names).toContain('task_links');
      expect(names).toContain('oauth_clients');
    } finally {
      process.chdir(origCwd);
      db.close();
    }
  });
});
