import Database from 'bun:sqlite';
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTestDatabase } from '../test-helper';

const testDb = createTestDatabase();
mock.module('../../src/config/database', () => ({ db: testDb }));

import { runMigrations } from '../../src/config/migrations';
import { handleRequest } from '../../src/index';
import { boardService } from '../../src/services/board.service';
import { commentService } from '../../src/services/comment.service';
import { labelService } from '../../src/services/label.service';
import { linkService } from '../../src/services/link.service';
import { oauthService } from '../../src/services/oauth.service';
import { taskService } from '../../src/services/task.service';
import { teamService } from '../../src/services/team.service';
import { tokenService } from '../../src/services/token.service';
import { userService } from '../../src/services/user.service';

const BASE = 'http://localhost';
const PASSWORD = 'Password123!';

function postForm(path: string, data: Record<string, string>, cookie?: string): Request {
  const headers: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded',
    Origin: BASE,
  };
  if (cookie) headers.Cookie = cookie;
  return new Request(`${BASE}${path}`, {
    method: 'POST',
    headers,
    body: new URLSearchParams(data).toString(),
  });
}

function patchForm(path: string, data: Record<string, string>, cookie: string): Request {
  return new Request(`${BASE}${path}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Origin: BASE,
      Cookie: cookie,
    },
    body: new URLSearchParams(data).toString(),
  });
}

describe('Small-team readiness integration tests', () => {
  beforeEach(() => {
    testDb.run('DELETE FROM oauth_tokens');
    testDb.run('DELETE FROM oauth_codes');
    testDb.run('DELETE FROM oauth_clients');
    testDb.run('DELETE FROM task_comments');
    testDb.run('DELETE FROM task_labels');
    testDb.run('DELETE FROM labels');
    testDb.run('DELETE FROM task_checklist');
    testDb.run('DELETE FROM tasks');
    testDb.run('DELETE FROM columns');
    testDb.run('DELETE FROM boards');
    testDb.run('DELETE FROM team_members');
    testDb.run('DELETE FROM teams');
    testDb.run('DELETE FROM sessions');
    testDb.run('DELETE FROM users');
    delete process.env.REGISTRATION_MODE;
  });

  test('RBAC: member blocked from invite link, ex-member blocked from comment delete, label delete admin-only', async () => {
    const owner = await userService.register({
      email: 'owner@team.local',
      password: PASSWORD,
      displayName: 'Owner',
    });
    const member = await userService.register({
      email: 'member@team.local',
      password: PASSWORD,
      displayName: 'Member',
    });
    const team = await teamService.createTeam({ name: 'RBAC Team', ownerId: owner.user.id });
    teamService.addMember(team.id, member.user.id, 'member');
    const board = await boardService.createBoard({ teamId: team.id, name: 'Main' });
    const colId = boardService.getColumnsForBoard(board.id)[0]?.id ?? '';
    const task = await taskService.createTask({
      columnId: colId,
      title: 'RBAC Task',
      createdBy: owner.user.id,
    });
    const comment = commentService.add(task.id, member.user.id, 'My old comment');
    const label = labelService.create(team.id, 'Ops', '#6366f1');

    // Member cannot fetch secret invite link
    const memberInvite = await handleRequest(
      new Request(`${BASE}/teams/${team.slug}/invite`, {
        headers: { Cookie: `session_id=${member.sessionId}` },
      })
    );
    expect(memberInvite?.status).toBe(403);

    // Owner CAN fetch invite link
    const ownerInvite = await handleRequest(
      new Request(`${BASE}/teams/${team.slug}/invite`, {
        headers: { Cookie: `session_id=${owner.sessionId}` },
      })
    );
    expect(ownerInvite?.status).toBe(200);

    // Member cannot delete team label; owner can
    const memberDelLabel = await handleRequest(
      new Request(`${BASE}/teams/${team.slug}/labels/${label.id}`, {
        method: 'DELETE',
        headers: { Cookie: `session_id=${member.sessionId}`, Origin: BASE },
      })
    );
    expect(memberDelLabel?.status).toBe(403);

    const ownerDelLabel = await handleRequest(
      new Request(`${BASE}/teams/${team.slug}/labels/${label.id}`, {
        method: 'DELETE',
        headers: { Cookie: `session_id=${owner.sessionId}`, Origin: BASE },
      })
    );
    expect(ownerDelLabel?.status).toBe(200);

    // Remove member → ex-member cannot delete their old comment
    teamService.removeMember(team.id, member.user.id);
    const exMemberDelComment = await handleRequest(
      postForm(`/comments/${comment.id}/delete`, {}, `session_id=${member.sessionId}`)
    );
    expect(exMemberDelComment?.status).toBe(403);
  });

  test('PATCH/update endpoints allow clearing assignee, dueDate, description, and WIP limit', async () => {
    const owner = await userService.register({
      email: 'clear@team.local',
      password: PASSWORD,
      displayName: 'Clear Owner',
    });
    const cookie = `session_id=${owner.sessionId}`;
    const team = await teamService.createTeam({ name: 'Clear Team', ownerId: owner.user.id });
    const board = await boardService.createBoard({ teamId: team.id, name: 'Clear Board' });
    const colId = boardService.getColumnsForBoard(board.id)[0]?.id ?? '';
    await boardService.updateColumn(colId, { wipLimit: 4 });
    const task = await taskService.createTask({
      columnId: colId,
      title: 'Clearable',
      description: 'Some text',
      assigneeId: owner.user.id,
      dueDate: '2026-12-31',
      createdBy: owner.user.id,
    });

    const unassignRes = await handleRequest(
      patchForm(`/tasks/${task.id}/assignee`, { assigneeId: '' }, cookie)
    );
    expect(unassignRes?.status).toBe(200);
    expect(taskService.getById(task.id).assigneeId).toBeNull();

    const clearDueRes = await handleRequest(
      patchForm(`/tasks/${task.id}/dueDate`, { dueDate: '' }, cookie)
    );
    expect(clearDueRes?.status).toBe(200);
    expect(taskService.getById(task.id).dueDate).toBeNull();

    const clearDescRes = await handleRequest(
      patchForm(`/tasks/${task.id}/description`, { description: '' }, cookie)
    );
    expect(clearDescRes?.status).toBe(204);
    expect(taskService.getById(task.id).description).toBeNull();

    const clearWipRes = await handleRequest(
      postForm(
        `/teams/${team.slug}/boards/${board.slug}/columns/${colId}`,
        { name: 'Backlog', wipLimit: '' },
        cookie
      )
    );
    expect(clearWipRes?.status).toBe(302);
    expect(boardService.getColumnById(colId).wipLimit).toBeNull();
  });

  test('transfer ownership endpoint enforces owner-only and swaps roles', async () => {
    const owner = await userService.register({
      email: 'old-owner@team.local',
      password: PASSWORD,
      displayName: 'Old Owner',
    });
    const member = await userService.register({
      email: 'new-owner@team.local',
      password: PASSWORD,
      displayName: 'New Owner',
    });
    const team = await teamService.createTeam({ name: 'Xfer Team', ownerId: owner.user.id });
    teamService.addMember(team.id, member.user.id, 'member');

    const denied = await handleRequest(
      postForm(
        `/teams/${team.slug}/transfer-ownership`,
        { newOwnerId: member.user.id },
        `session_id=${member.sessionId}`
      )
    );
    expect(denied?.status).toBe(403);

    const ok = await handleRequest(
      postForm(
        `/teams/${team.slug}/transfer-ownership`,
        { newOwnerId: member.user.id },
        `session_id=${owner.sessionId}`
      )
    );
    expect(ok?.status).toBe(302);
    expect(teamService.getById(team.id).ownerId).toBe(member.user.id);
    expect(teamService.getMemberRole(team.id, owner.user.id)).toBe('admin');
  });

  test('duplicate task copies labels and checklist items and clamps title to 200 chars', async () => {
    const owner = await userService.register({
      email: 'dup@team.local',
      password: PASSWORD,
      displayName: 'Dup User',
    });
    const team = await teamService.createTeam({ name: 'Dup Team', ownerId: owner.user.id });
    const board = await boardService.createBoard({ teamId: team.id, name: 'Dup Board' });
    const colId = boardService.getColumnsForBoard(board.id)[0]?.id ?? '';
    const longTitle = 'A'.repeat(200);
    const task = await taskService.createTask({
      columnId: colId,
      title: longTitle,
      createdBy: owner.user.id,
    });
    const lbl = labelService.create(team.id, 'KeepMe', '#10b981');
    labelService.addToTask(task.id, lbl.id);
    taskService.addChecklistItem(task.id, 'First step');

    const res = await handleRequest(
      postForm(`/tasks/${task.id}/duplicate`, {}, `session_id=${owner.sessionId}`)
    );
    expect(res?.status).toBe(302);

    const all = taskService.getTasksForColumn(colId);
    expect(all).toHaveLength(2);
    const copy = all.find((t) => t.id !== task.id);
    expect(copy).toBeDefined();
    expect(copy?.title.length).toBeLessThanOrEqual(200);
    expect(copy?.title.endsWith(' (copy)')).toBe(true);
    expect(labelService.listForTask(copy?.id ?? '').map((l) => l.name)).toEqual(['KeepMe']);
    expect(taskService.getChecklist(copy?.id ?? '').map((c) => c.text)).toEqual(['First step']);
  });

  test('REGISTRATION_MODE enforces closed and invite_only (with first-user bootstrap)', async () => {
    try {
      process.env.REGISTRATION_MODE = 'closed';
      const closedRes = await handleRequest(
        postForm('/register', {
          email: 'blocked@team.local',
          displayName: 'Blocked',
          password: PASSWORD,
          confirmPassword: PASSWORD,
        })
      );
      expect(closedRes?.status).toBe(403);

      // invite_only allows bootstrapping the very first user (0 users exist)
      process.env.REGISTRATION_MODE = 'invite_only';
      const firstRes = await handleRequest(
        postForm('/register', {
          email: 'first@team.local',
          displayName: 'First Admin',
          password: PASSWORD,
          confirmPassword: PASSWORD,
        })
      );
      expect(firstRes?.status).toBe(302);

      // Second user without invite link is blocked
      const uninvitedRes = await handleRequest(
        postForm('/register', {
          email: 'second@team.local',
          displayName: 'Second',
          password: PASSWORD,
          confirmPassword: PASSWORD,
        })
      );
      expect(uninvitedRes?.status).toBe(403);

      // Second user WITH valid invite redirect is allowed
      const firstUser = testDb
        .prepare('SELECT id FROM users WHERE email = ?')
        .get('first@team.local') as {
        id: string;
      };
      const team = await teamService.createTeam({
        name: 'Invite Only Team',
        ownerId: firstUser.id,
      });
      const token = teamService.getOrCreateInviteToken(team.id);
      const invitedRes = await handleRequest(
        postForm('/register', {
          email: 'invited@team.local',
          displayName: 'Invited User',
          password: PASSWORD,
          confirmPassword: PASSWORD,
          redirect: `/teams/${team.slug}/join?token=${encodeURIComponent(token)}`,
        })
      );
      expect(invitedRes?.status).toBe(302);
      expect(invitedRes?.headers.get('Location')).toContain(`/teams/${team.slug}/join?token=`);
    } finally {
      delete process.env.REGISTRATION_MODE;
    }
  });

  test('CLI scripts: backup.ts creates readable snapshot + uploads copy; reset-password.ts updates hash & revokes sessions/OAuth', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'clickdown-ops-test-'));
    try {
      const dbPath = join(dir, 'clickdown.db');
      const uploadDir = join(dir, 'uploads');
      const backupDest = join(dir, 'backups');
      const tmpDb = new Database(dbPath, { create: true });
      tmpDb.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
      runMigrations(tmpDb);
      const now = new Date().toISOString();
      tmpDb
        .prepare(
          'INSERT INTO users (id, email, password_hash, display_name, avatar_seed) VALUES (?, ?, ?, ?, ?)'
        )
        .run('u1', 'ops@team.local', 'old-hash', 'Ops User', 'seed1');
      tmpDb
        .prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)')
        .run('s1', 'u1', new Date(Date.now() + 86_400_000).toISOString());
      tmpDb
        .prepare(
          'INSERT INTO oauth_clients (client_id, client_name, redirect_uris, created_at) VALUES (?, ?, ?, ?)'
        )
        .run('c1', 'Agent', '["http://127.0.0.1/cb"]', now);
      tmpDb
        .prepare(
          `INSERT INTO oauth_tokens (id, client_id, user_id, access_token_hash, refresh_token_hash, scope, access_expires_at, refresh_expires_at, created_at)
           VALUES ('ot1', 'c1', 'u1', 'ah1', 'rh1', 'mcp:tools', ?, ?, ?)`
        )
        .run(
          new Date(Date.now() + 3_600_000).toISOString(),
          new Date(Date.now() + 86_400_000).toISOString(),
          now
        );
      tmpDb.close();

      // Add a dummy upload file
      const { mkdirSync, readdirSync } = await import('node:fs');
      mkdirSync(uploadDir, { recursive: true });
      writeFileSync(join(uploadDir, 'hello.txt'), 'backup me');

      const env = { ...process.env, DB_PATH: dbPath, UPLOAD_DIR: uploadDir };
      const bunBin = process.execPath;

      // Run backup.ts
      const backupProc = Bun.spawn([bunBin, 'scripts/backup.ts', backupDest], { env });
      expect(await backupProc.exited).toBe(0);
      const subdirs = readdirSync(backupDest);
      expect(subdirs).toHaveLength(1);
      const snapDir = join(backupDest, subdirs[0] ?? '');
      expect(existsSync(join(snapDir, 'clickdown.db'))).toBe(true);
      expect(existsSync(join(snapDir, 'uploads', 'hello.txt'))).toBe(true);

      const snapDb = new Database(join(snapDir, 'clickdown.db'), { readonly: true });
      const userRow = snapDb.prepare('SELECT email FROM users WHERE id = ?').get('u1') as {
        email: string;
      };
      snapDb.close();
      expect(userRow.email).toBe('ops@team.local');

      // Run reset-password.ts
      const resetProc = Bun.spawn(
        [bunBin, 'scripts/reset-password.ts', 'ops@team.local', 'BrandNewPass9!'],
        { env }
      );
      expect(await resetProc.exited).toBe(0);

      const afterDb = new Database(dbPath, { readonly: true });
      const updatedUser = afterDb
        .prepare('SELECT password_hash FROM users WHERE id = ?')
        .get('u1') as {
        password_hash: string;
      };
      const sessionCount = afterDb
        .prepare('SELECT COUNT(*) as c FROM sessions WHERE user_id = ?')
        .get('u1') as {
        c: number;
      };
      const activeOAuth = afterDb
        .prepare('SELECT COUNT(*) as c FROM oauth_tokens WHERE user_id = ? AND revoked_at IS NULL')
        .get('u1') as { c: number };
      afterDb.close();

      expect(updatedUser.password_hash).not.toBe('old-hash');
      expect(updatedUser.password_hash.startsWith('$2')).toBe(true);
      expect(sessionCount.c).toBe(0);
      expect(activeOAuth.c).toBe(0);
      // Reference oauthService so import stays purposeful
      expect(typeof oauthService.revokeAllForUser).toBe('function');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('RBAC: viewer is read-only across web & MCP; member cannot bulk-delete, purge, or delete others items', async () => {
    const owner = await userService.register({
      email: 'rbac-owner@team.local',
      displayName: 'RBAC Owner',
      password: PASSWORD,
    });
    const member = await userService.register({
      email: 'rbac-member@team.local',
      displayName: 'RBAC Member',
      password: PASSWORD,
    });
    const viewer = await userService.register({
      email: 'rbac-viewer@team.local',
      displayName: 'RBAC Viewer',
      password: PASSWORD,
    });
    const team = await teamService.createTeam({ name: 'RBAC Team', ownerId: owner.user.id });
    teamService.addMember(team.id, member.user.id, 'member');
    teamService.addMember(team.id, viewer.user.id, 'member');

    // Owner changes member to viewer via HTTP route
    const roleRes = await handleRequest(
      postForm(
        `/teams/${team.slug}/members/${viewer.user.id}/role`,
        { role: 'viewer' },
        `session_id=${owner.sessionId}`
      )
    );
    expect(roleRes?.status).toBe(302);
    expect(teamService.getMemberRole(team.id, viewer.user.id)).toBe('viewer');

    const board = await boardService.createBoard({
      teamId: team.id,
      name: 'RBAC Board',
      description: '',
    });
    const cols = boardService.getColumnsForBoard(board.id);
    const colId = cols[0]?.id ?? '';
    const ownerTask = await taskService.createTask({
      columnId: colId,
      title: 'Owner Task',
      createdBy: owner.user.id,
    });
    const ownerLink = linkService.add(
      ownerTask.id,
      owner.user.id,
      'https://github.com/acme/repo/pull/1',
      'Owner PR'
    );
    const memberTask = await taskService.createTask({
      columnId: colId,
      title: 'Member Task',
      createdBy: member.user.id,
    });
    const memberLink = linkService.add(
      memberTask.id,
      member.user.id,
      'https://github.com/acme/repo/pull/2',
      'Member PR'
    );

    // Viewer CAN read team, board, and task modal
    const viewBoardRes = await handleRequest(
      new Request(`${BASE}/teams/${team.slug}/boards/${board.slug}`, {
        headers: { Cookie: `session_id=${viewer.sessionId}` },
      })
    );
    expect(viewBoardRes?.status).toBe(200);
    const boardHtml = await (viewBoardRes as Response).text();
    expect(boardHtml).toContain('view-only access');
    expect(boardHtml).toContain('data-readonly="true"');

    const viewModalRes = await handleRequest(
      new Request(`${BASE}/tasks/${ownerTask.id}`, {
        headers: { Cookie: `session_id=${viewer.sessionId}`, 'HX-Request': 'true' },
      })
    );
    expect(viewModalRes?.status).toBe(200);

    // Viewer gets 403 on all mutations
    const viewerCookie = `session_id=${viewer.sessionId}`;
    const viewerChecks = await Promise.all([
      handleRequest(
        postForm(
          `/teams/${team.slug}/boards/${board.slug}/tasks`,
          { columnId: colId, title: 'Nope' },
          viewerCookie
        )
      ),
      handleRequest(
        new Request(`${BASE}/tasks/${ownerTask.id}/title`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Origin: BASE,
            Cookie: viewerCookie,
          },
          body: 'title=Hacked',
        })
      ),
      handleRequest(postForm(`/tasks/${ownerTask.id}/move`, { columnId: colId }, viewerCookie)),
      handleRequest(postForm(`/tasks/${ownerTask.id}/archive`, {}, viewerCookie)),
      handleRequest(postForm(`/tasks/${ownerTask.id}/duplicate`, {}, viewerCookie)),
      handleRequest(postForm(`/tasks/${ownerTask.id}/comments`, { body: 'Hi' }, viewerCookie)),
      handleRequest(postForm(`/tasks/${ownerTask.id}/checklist`, { text: 'Item' }, viewerCookie)),
      handleRequest(
        postForm(`/tasks/${ownerTask.id}/links`, { url: 'https://example.com' }, viewerCookie)
      ),
      handleRequest(
        postForm(`/columns/${colId}/tasks/reorder`, { taskIds: ownerTask.id }, viewerCookie)
      ),
    ]);
    for (const r of viewerChecks) {
      expect(r?.status).toBe(403);
    }

    // Viewer MCP: read allowed, write rejected
    const viewerToken = tokenService.create(viewer.user.id, 'viewer-mcp').token;
    const mcpCall = (name: string, args: Record<string, unknown>) =>
      handleRequest(
        new Request(`${BASE}/api/mcp`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${viewerToken}`,
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name, arguments: args },
          }),
        })
      );
    const readMcp = (await (
      await mcpCall('list_tasks', {
        teamSlug: team.slug,
        boardSlug: board.slug,
      })
    )?.json()) as { result: { isError?: boolean } };
    expect(readMcp.result.isError).toBeUndefined();

    const writeMcp = (await (
      await mcpCall('create_task', {
        teamSlug: team.slug,
        boardSlug: board.slug,
        title: 'Blocked',
      })
    )?.json()) as { result: { isError?: boolean } };
    expect(writeMcp.result.isError).toBe(true);

    // Member CANNOT bulk-delete, purge, or delete owner's task/link
    const memberCookie = `session_id=${member.sessionId}`;
    taskService.archiveTask(ownerTask.id);
    const memberBulk = await handleRequest(
      postForm(`/boards/${board.id}/tasks/bulk-delete`, { taskIds: memberTask.id }, memberCookie)
    );
    expect(memberBulk?.status).toBe(403);
    const memberPurge = await handleRequest(
      postForm(`/tasks/${ownerTask.id}/purge`, {}, memberCookie)
    );
    expect(memberPurge?.status).toBe(403);
    const memberDelOwnerTask = await handleRequest(
      postForm(
        `/teams/${team.slug}/boards/${board.slug}/tasks/${ownerTask.id}/delete`,
        {},
        memberCookie
      )
    );
    expect(memberDelOwnerTask?.status).toBe(403);
    const memberDelOwnerLink = await handleRequest(
      new Request(`${BASE}/links/${ownerLink.id}`, {
        method: 'DELETE',
        headers: { Origin: BASE, Cookie: memberCookie },
      })
    );
    expect(memberDelOwnerLink?.status).toBe(403);

    // Member CAN delete own link and own task
    const memberDelOwnLink = await handleRequest(
      new Request(`${BASE}/links/${memberLink.id}`, {
        method: 'DELETE',
        headers: { Origin: BASE, Cookie: memberCookie },
      })
    );
    expect(memberDelOwnLink?.status).toBe(200);
    const memberDelOwnTask = await handleRequest(
      postForm(
        `/teams/${team.slug}/boards/${board.slug}/tasks/${memberTask.id}/delete`,
        {},
        memberCookie
      )
    );
    expect(memberDelOwnTask?.status).toBe(302);

    // Owner CAN purge owner's archived task
    const ownerPurge = await handleRequest(
      postForm(`/tasks/${ownerTask.id}/purge`, {}, `session_id=${owner.sessionId}`)
    );
    expect(ownerPurge?.status).toBe(200);
  });
});
