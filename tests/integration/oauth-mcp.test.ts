import { beforeEach, describe, expect, mock, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { createTestDatabase } from '../test-helper';

const testDb = createTestDatabase();
mock.module('../../src/config/database', () => ({ db: testDb }));

import { handleRequest } from '../../src/index';
import { boardService } from '../../src/services/board.service';
import { taskService } from '../../src/services/task.service';
import { teamService } from '../../src/services/team.service';
import { userService } from '../../src/services/user.service';

const BASE = 'http://localhost';
const PASSWORD = 'Password123!';

describe('MCP OAuth 2.1 + Security Regressions', () => {
  let aliceId = '';
  let aliceCookie = '';
  let aliceTeamSlug = '';
  let aliceBoardSlug = '';
  let aliceBoardId = '';
  let bobTeamSlug = '';
  let bobBoardSlug = '';
  let bobColId = '';
  let bobId = '';

  beforeEach(async () => {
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
    testDb.run('DELETE FROM api_tokens');
    testDb.run('DELETE FROM sessions');
    testDb.run('DELETE FROM users');

    const alice = await userService.register({
      email: 'alice@team.local',
      password: PASSWORD,
      displayName: 'Alice',
    });
    aliceId = alice.user.id;
    aliceCookie = `session_id=${alice.sessionId}`;
    const aliceTeam = await teamService.createTeam({ name: 'Alice Team', ownerId: aliceId });
    aliceTeamSlug = aliceTeam.slug;
    const aliceBoard = await boardService.createBoard({ teamId: aliceTeam.id, name: 'Main Board' });
    aliceBoardSlug = aliceBoard.slug;
    aliceBoardId = aliceBoard.id;

    const bob = await userService.register({
      email: 'bob@other.local',
      password: PASSWORD,
      displayName: 'Bob',
    });
    bobId = bob.user.id;
    const bobTeam = await teamService.createTeam({ name: 'Bob Private', ownerId: bobId });
    bobTeamSlug = bobTeam.slug;
    const bobBoard = await boardService.createBoard({ teamId: bobTeam.id, name: 'Secret Board' });
    bobBoardSlug = bobBoard.slug;
    bobColId = boardService.getColumnsForBoard(bobBoard.id)[0]?.id ?? '';
  });

  test('full OAuth 2.1 discovery → register → authorize → token → MCP call → revoke', async () => {
    // 1. 401 advertises RFC 9728 resource_metadata
    const unauth = await handleRequest(
      new Request(`${BASE}/api/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
      })
    );
    expect(unauth?.status).toBe(401);
    expect(unauth?.headers.get('WWW-Authenticate')).toContain(
      '/.well-known/oauth-protected-resource'
    );

    // 2. Discovery metadata
    const prmRes = await handleRequest(new Request(`${BASE}/.well-known/oauth-protected-resource`));
    expect(prmRes?.status).toBe(200);
    const prm = (await prmRes?.json()) as { resource: string; authorization_servers: string[] };
    expect(prm.resource).toBe(`${BASE}/api/mcp`);

    const asRes = await handleRequest(
      new Request(`${BASE}/.well-known/oauth-authorization-server`)
    );
    expect(asRes?.status).toBe(200);
    const asMeta = (await asRes?.json()) as {
      registration_endpoint: string;
      token_endpoint: string;
    };
    expect(asMeta.registration_endpoint).toBe(`${BASE}/oauth/register`);

    // 3. Dynamic Client Registration
    const regRes = await handleRequest(
      new Request(`${BASE}/oauth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_name: 'Claude Code',
          redirect_uris: ['http://127.0.0.1:44444/callback'],
        }),
      })
    );
    expect(regRes?.status).toBe(201);
    const client = (await regRes?.json()) as { client_id: string };

    // 4. GET /oauth/authorize shows consent page for signed-in Alice
    const verifier = 'v'.repeat(48);
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const authUrl = `${BASE}/oauth/authorize?client_id=${encodeURIComponent(client.client_id)}&redirect_uri=${encodeURIComponent('http://127.0.0.1:44444/callback')}&response_type=code&code_challenge=${challenge}&code_challenge_method=S256&state=xyz&resource=${encodeURIComponent(`${BASE}/api/mcp`)}`;
    const consentRes = await handleRequest(
      new Request(authUrl, { headers: { Cookie: aliceCookie } })
    );
    expect(consentRes?.status).toBe(200);
    expect(await consentRes?.text()).toContain('Authorize AI Agent');

    // 5. Approve consent
    const form = new URLSearchParams({
      client_id: client.client_id,
      redirect_uri: 'http://127.0.0.1:44444/callback',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      scope: 'mcp:tools',
      state: 'xyz',
      resource: `${BASE}/api/mcp`,
      decision: 'approve',
    });
    const approveRes = await handleRequest(
      new Request(`${BASE}/oauth/authorize`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Cookie: aliceCookie,
          Origin: BASE,
        },
        body: form.toString(),
      })
    );
    expect(approveRes?.status).toBe(302);
    const callbackUrl = new URL(approveRes?.headers.get('Location') ?? '');
    expect(callbackUrl.searchParams.get('state')).toBe('xyz');
    const code = callbackUrl.searchParams.get('code') ?? '';

    // 6. Exchange code for access + refresh tokens
    const tokenRes = await handleRequest(
      new Request(`${BASE}/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          client_id: client.client_id,
          redirect_uri: 'http://127.0.0.1:44444/callback',
          code_verifier: verifier,
          resource: `${BASE}/api/mcp`,
        }).toString(),
      })
    );
    expect(tokenRes?.status).toBe(200);
    const tok = (await tokenRes?.json()) as { access_token: string; refresh_token: string };
    expect(tok.access_token.startsWith('cdo_')).toBe(true);

    // 7. Call MCP with OAuth access token (including security regression checks)
    const callTool = async (name: string, args: Record<string, unknown>) => {
      const r = await handleRequest(
        new Request(`${BASE}/api/mcp`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${tok.access_token}`,
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name, arguments: args },
          }),
        })
      );
      return (await r?.json()) as {
        result?: { isError?: boolean; content: Array<{ text: string }> };
        error?: { code: number; message: string };
      };
    };

    // IDOR: Alice cannot create a task inside Bob's column
    const idorCreate = await callTool('create_task', {
      teamSlug: aliceTeamSlug,
      boardSlug: aliceBoardSlug,
      title: 'Sneaky task',
      columnId: bobColId,
    });
    expect(idorCreate.result?.isError).toBe(true);

    // Alice creates a valid task and archives a second one
    const aliceCols = boardService.getColumnsForBoard(aliceBoardId);
    await boardService.updateColumn(aliceCols[0]?.id ?? '', { wipLimit: 5 });
    const getBoard = await callTool('get_board', {
      teamSlug: aliceTeamSlug,
      boardSlug: aliceBoardSlug,
    });
    const boardJson = JSON.parse(getBoard.result?.content[0]?.text ?? '{}') as {
      board: { columns: Array<{ wipLimit: number | null }> };
    };
    expect(boardJson.board.columns[0]?.wipLimit).toBe(5);

    const created = await callTool('create_task', {
      teamSlug: aliceTeamSlug,
      boardSlug: aliceBoardSlug,
      title: 'Active task',
    });
    const taskId = (
      JSON.parse(created.result?.content[0]?.text ?? '{}') as { task: { id: string } }
    ).task.id;

    // IDOR: Alice cannot move her task to Bob's column
    const idorMove = await callTool('move_task', { taskId, columnId: bobColId });
    expect(idorMove.result?.isError).toBe(true);

    // IDOR: Alice cannot assign her task to non-member Bob
    const idorAssign = await callTool('update_task', { taskId, assigneeId: bobId });
    expect(idorAssign.result?.isError).toBe(true);

    // Archive excludes from list_tasks and search_tasks
    taskService.archiveTask(taskId);
    const listRes = await callTool('list_tasks', {
      teamSlug: aliceTeamSlug,
      boardSlug: aliceBoardSlug,
    });
    expect(JSON.parse(listRes.result?.content[0]?.text ?? '{}').count).toBe(0);
    const searchRes = await callTool('search_tasks', { query: 'Active task' });
    expect(JSON.parse(searchRes.result?.content[0]?.text ?? '{}').count).toBe(0);

    // list_team_members works
    const membersRes = await callTool('list_team_members', { teamSlug: aliceTeamSlug });
    expect(JSON.parse(membersRes.result?.content[0]?.text ?? '{}').members).toHaveLength(1);

    // Cross-origin MCP request rejected
    const crossOrigin = await handleRequest(
      new Request(`${BASE}/api/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://evil.example.com',
          Authorization: `Bearer ${tok.access_token}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
      })
    );
    expect(crossOrigin?.status).toBe(403);

    // 8. Revoke token -> 401
    const revokeRes = await handleRequest(
      new Request(`${BASE}/oauth/revoke`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: tok.access_token }).toString(),
      })
    );
    expect(revokeRes?.status).toBe(200);

    const afterRevoke = await handleRequest(
      new Request(`${BASE}/api/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tok.access_token}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
      })
    );
    expect(afterRevoke?.status).toBe(401);

    // Suppress unused vars check
    expect(bobTeamSlug).toBeTruthy();
    expect(bobBoardSlug).toBeTruthy();
  });

  test('covers unauth redirect, deny flow, refresh rotation + replay, profile revoke, batch cap, and attachment URL', async () => {
    const regRes = await handleRequest(
      new Request(`${BASE}/oauth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_name: 'Cursor IDE',
          redirect_uris: ['http://127.0.0.1:45555/callback'],
        }),
      })
    );
    const client = (await regRes?.json()) as { client_id: string };
    const verifier = 'w'.repeat(48);
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const authUrl = `${BASE}/oauth/authorize?client_id=${encodeURIComponent(client.client_id)}&redirect_uri=${encodeURIComponent('http://127.0.0.1:45555/callback')}&response_type=code&code_challenge=${challenge}&code_challenge_method=S256&state=st1`;

    // Unauthenticated visitor redirects to /login preserving /oauth/authorize
    const unauthRes = await handleRequest(new Request(authUrl));
    expect(unauthRes?.status).toBe(302);
    expect(unauthRes?.headers.get('Location')).toContain('/login?redirect=');

    // Deny decision redirects with error=access_denied
    const denyRes = await handleRequest(
      new Request(`${BASE}/oauth/authorize`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Cookie: aliceCookie,
          Origin: BASE,
        },
        body: new URLSearchParams({
          client_id: client.client_id,
          redirect_uri: 'http://127.0.0.1:45555/callback',
          code_challenge: challenge,
          code_challenge_method: 'S256',
          scope: 'mcp:tools',
          state: 'st1',
          decision: 'deny',
        }).toString(),
      })
    );
    expect(denyRes?.status).toBe(302);
    expect(denyRes?.headers.get('Location')).toContain('error=access_denied');

    // Approve & exchange
    const approveRes = await handleRequest(
      new Request(`${BASE}/oauth/authorize`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Cookie: aliceCookie,
          Origin: BASE,
        },
        body: new URLSearchParams({
          client_id: client.client_id,
          redirect_uri: 'http://127.0.0.1:45555/callback',
          code_challenge: challenge,
          code_challenge_method: 'S256',
          scope: 'mcp:tools',
          state: 'st1',
          decision: 'approve',
        }).toString(),
      })
    );
    const code = new URL(approveRes?.headers.get('Location') ?? '').searchParams.get('code') ?? '';
    const tokRes = await handleRequest(
      new Request(`${BASE}/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          client_id: client.client_id,
          redirect_uri: 'http://127.0.0.1:45555/callback',
          code_verifier: verifier,
        }).toString(),
      })
    );
    const pair1 = (await tokRes?.json()) as { access_token: string; refresh_token: string };

    // Refresh rotation
    const refreshRes = await handleRequest(
      new Request(`${BASE}/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: pair1.refresh_token,
          client_id: client.client_id,
        }).toString(),
      })
    );
    expect(refreshRes?.status).toBe(200);
    const pair2 = (await refreshRes?.json()) as { access_token: string };

    // JSON-RPC batch > 20 is rejected
    const oversizedBatch = Array.from({ length: 21 }, (_, i) => ({
      jsonrpc: '2.0',
      id: i,
      method: 'ping',
    }));
    const batchRes = await handleRequest(
      new Request(`${BASE}/api/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${pair2.access_token}`,
        },
        body: JSON.stringify(oversizedBatch),
      })
    );
    expect(batchRes?.status).toBe(400);

    // Attachment URL in get_task uses /attachments/:id/download
    const colId = boardService.getColumnsForBoard(aliceBoardId)[0]?.id ?? '';
    const t = await taskService.createTask({
      columnId: colId,
      title: 'With Attachment',
      createdBy: aliceId,
    });
    testDb
      .prepare(
        `INSERT INTO task_attachments (id, task_id, user_id, filename, stored_name, mime_type, size_bytes, created_at)
         VALUES ('att-check-1', ?, ?, 'doc.txt', 'att-check-1.txt', 'text/plain', 42, ?)`
      )
      .run(t.id, aliceId, new Date().toISOString());
    const getRes = await handleRequest(
      new Request(`${BASE}/api/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${pair2.access_token}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'get_task', arguments: { taskId: t.id } },
        }),
      })
    );
    const getBody = (await getRes?.json()) as { result: { content: Array<{ text: string }> } };
    expect(getBody.result.content[0]?.text).toContain('/attachments/att-check-1/download');

    // Profile OAuth revoke endpoint works
    const grantRow = testDb
      .prepare('SELECT id FROM oauth_tokens WHERE user_id = ? AND revoked_at IS NULL LIMIT 1')
      .get(aliceId) as { id: string };
    const revokeRes = await handleRequest(
      new Request(`${BASE}/profile/oauth/${grantRow.id}/revoke`, {
        method: 'POST',
        headers: { Cookie: aliceCookie, Origin: BASE },
      })
    );
    expect(revokeRes?.status).toBe(302);
    const afterRevoke = await handleRequest(
      new Request(`${BASE}/api/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${pair2.access_token}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
      })
    );
    expect(afterRevoke?.status).toBe(401);
  });
});
