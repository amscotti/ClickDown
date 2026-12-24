import { Database } from 'bun:sqlite';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { runMigrations } from '../../src/config/migrations';

const testDb = new Database(':memory:');
testDb.exec('PRAGMA foreign_keys = ON');
runMigrations(testDb);

import { mock } from 'bun:test';

mock.module('../../src/config/database', () => ({ db: testDb }));

const { deriveLinkTitle, getLinkHost, linkService, validateTaskLinkUrl } = await import(
  '../../src/services/link.service'
);

let userId: string;
let taskId: string;

beforeAll(() => {
  const now = new Date().toISOString();
  userId = 'u-link-test';
  taskId = 't-link-test';
  testDb
    .prepare(
      'INSERT INTO users (id, email, password_hash, display_name, avatar_seed, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
    .run(userId, 'link@test.local', 'hash', 'Link Tester', 'seed', now, now);
  testDb
    .prepare('INSERT INTO teams (id, name, slug, owner_id) VALUES (?, ?, ?, ?)')
    .run('tm-1', 'Team', 'team', userId);
  testDb
    .prepare('INSERT INTO boards (id, team_id, name, slug) VALUES (?, ?, ?, ?)')
    .run('b-1', 'tm-1', 'Board', 'board');
  testDb
    .prepare('INSERT INTO columns (id, board_id, name, position) VALUES (?, ?, ?, ?)')
    .run('c-1', 'b-1', 'To Do', 0);
  testDb
    .prepare(
      'INSERT INTO tasks (id, column_id, title, position, created_by) VALUES (?, ?, ?, ?, ?)'
    )
    .run(taskId, 'c-1', 'Task', 0, userId);
});

afterAll(() => {
  testDb.close();
});

describe('validateTaskLinkUrl', () => {
  test('accepts valid public, localhost, internal-network, and IP URLs', () => {
    expect(validateTaskLinkUrl('https://github.com/org/repo/pull/42')).toBe(
      'https://github.com/org/repo/pull/42'
    );
    expect(validateTaskLinkUrl('  http://localhost:3000/foo  ')).toBe('http://localhost:3000/foo');
    expect(validateTaskLinkUrl('https://git.corp.local/pr/1')).toBe('https://git.corp.local/pr/1');
    expect(validateTaskLinkUrl('http://10.0.1.5:8080/doc')).toBe('http://10.0.1.5:8080/doc');
    expect(validateTaskLinkUrl('http://[::1]:8080/metrics')).toBe('http://[::1]:8080/metrics');
  });

  test('rejects invalid, unsafe, credentialed, and bare-host URLs', () => {
    const bad = [
      '',
      '   ',
      'not-a-url',
      'javascript:alert(1)',
      'data:text/html,hi',
      'file:///etc/passwd',
      'ftp://example.com',
      'https://user:pass@example.com/private',
      'https://barehost/path',
      'https://example.com/has space',
      `https://example.com/${'a'.repeat(2050)}`,
    ];
    for (const url of bad) {
      expect(() => validateTaskLinkUrl(url)).toThrow();
    }
  });
});

describe('getLinkHost & deriveLinkTitle', () => {
  test('strips www. and derives compact display titles', () => {
    expect(getLinkHost('https://www.figma.com/file/abc/UI')).toBe('figma.com');
    expect(deriveLinkTitle('https://www.figma.com/file/abc/UI/')).toBe('figma.com/file/abc/UI');
    expect(deriveLinkTitle('https://example.com/')).toBe('example.com');
    expect(deriveLinkTitle(`https://example.com/${'x'.repeat(80)}`).length).toBeLessThanOrEqual(60);
  });
});

describe('linkService', () => {
  test('adds, lists, deletes links and validates title length', () => {
    const pr = linkService.add(taskId, userId, 'https://github.com/org/repo/pull/42', '  PR #42  ');
    expect(pr.title).toBe('PR #42');
    const figma = linkService.add(taskId, userId, 'https://www.figma.com/file/123', '   ');
    expect(figma.title).toBeNull();

    expect(() => linkService.add(taskId, userId, 'https://example.com', 'a'.repeat(121))).toThrow();

    const list = linkService.listForTask(taskId);
    expect(list.map((l) => l.id)).toEqual([pr.id, figma.id]);

    linkService.delete(pr.id);
    expect(linkService.getById(pr.id)).toBeNull();
    expect(linkService.listForTask(taskId).map((l) => l.id)).toEqual([figma.id]);
  });

  test('cascades delete when the parent task is deleted', () => {
    const tempTask = 't-link-cascade';
    testDb
      .prepare(
        'INSERT INTO tasks (id, column_id, title, position, created_by) VALUES (?, ?, ?, ?, ?)'
      )
      .run(tempTask, 'c-1', 'Cascade Task', 1, userId);
    const l = linkService.add(tempTask, userId, 'https://docs.example.com/spec', 'Spec');
    expect(linkService.getById(l.id)).not.toBeNull();

    testDb.prepare('DELETE FROM tasks WHERE id = ?').run(tempTask);
    expect(linkService.getById(l.id)).toBeNull();
  });
});
