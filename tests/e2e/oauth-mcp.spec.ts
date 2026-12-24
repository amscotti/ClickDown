import { createHash } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { setupBoard } from './helpers';
import { awaitWsOpen } from './realtime-helpers';

test.describe('MCP OAuth 2.1 browser flow & live board sync', () => {
  test('discovery → DCR → browser consent (PKCE) → MCP create_task live-updates owner board → disconnect', async ({
    page,
    request,
  }) => {
    const uid = Date.now();
    const { teamSlug, boardSlug } = await setupBoard(page, uid);
    const boardUrl = page.url();

    // 1. Verify RFC 9728 and RFC 8414 discovery metadata
    const prmRes = await request.get('/.well-known/oauth-protected-resource');
    expect(prmRes.ok()).toBe(true);
    const prm = (await prmRes.json()) as { resource: string; authorization_servers: string[] };
    expect(prm.resource).toContain('/api/mcp');

    const asRes = await request.get('/.well-known/oauth-authorization-server');
    expect(asRes.ok()).toBe(true);
    const asMeta = (await asRes.json()) as {
      authorization_endpoint: string;
      token_endpoint: string;
      registration_endpoint: string;
    };
    expect(asMeta.registration_endpoint).toContain('/oauth/register');

    // 2. Register an OAuth client via RFC 7591 Dynamic Client Registration
    const redirectUri = 'http://127.0.0.1:49999/callback';
    const regRes = await request.post('/oauth/register', {
      data: {
        client_name: `Claude E2E ${uid}`,
        redirect_uris: [redirectUri],
      },
    });
    expect(regRes.status()).toBe(201);
    const client = (await regRes.json()) as { client_id: string };

    // 3. Open /oauth/authorize with PKCE S256 challenge in browser
    const verifier = `e2e-verifier-${uid}-${'x'.repeat(32)}`;
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const authUrl = `/oauth/authorize?client_id=${encodeURIComponent(client.client_id)}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&code_challenge=${challenge}&code_challenge_method=S256&state=e2estate&resource=${encodeURIComponent(prm.resource)}`;

    await page.goto(authUrl);
    await expect(page.locator('h1')).toContainText('Authorize AI Agent');
    await expect(page.locator('.oauth-consent-card')).toContainText(`Claude E2E ${uid}`);
    await expect(page.locator('.oauth-scope-box')).toContainText('mcp:tools');

    // Capture CSP/console errors and the POST /oauth/authorize redirect target
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    let capturedCallback = '';
    page.on('response', (res) => {
      if (res.url().includes('/oauth/authorize') && res.request().method() === 'POST') {
        const loc = res.headers().location || '';
        if (loc) capturedCallback = loc;
        else errors.push(`POST /oauth/authorize status=${res.status()}`);
      }
    });
    await page.route(`${redirectUri}*`, async (route) => {
      capturedCallback = route.request().url();
      await route.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' });
    });

    await page.click('button[type="submit"][value="approve"]');
    await expect
      .poll(() => capturedCallback || (errors.length ? `ERR:${errors.join('|')}` : ''), {
        timeout: 10000,
      })
      .toContain('code=');
    const cbUrl = new URL(capturedCallback);
    expect(cbUrl.searchParams.get('state')).toBe('e2estate');
    const code = cbUrl.searchParams.get('code') ?? '';
    expect(code.length).toBeGreaterThan(10);
    await page.unroute(`${redirectUri}*`);

    // 4. Exchange authorization code + PKCE verifier for access + refresh tokens
    const tokenRes = await request.post('/oauth/token', {
      form: {
        grant_type: 'authorization_code',
        code,
        client_id: client.client_id,
        redirect_uri: redirectUri,
        code_verifier: verifier,
        resource: prm.resource,
      },
    });
    expect(tokenRes.ok()).toBe(true);
    const tok = (await tokenRes.json()) as { access_token: string; refresh_token: string };
    expect(tok.access_token.startsWith('cdo_')).toBe(true);

    // 5. Return to the owner's board, wait for WS connection, and mutate via MCP
    await awaitWsOpen(page, boardUrl);

    const agentTaskTitle = `Agent Task ${uid}`;
    const mcpRes = await request.post('/api/mcp', {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tok.access_token}`,
      },
      data: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'create_task',
          arguments: { teamSlug, boardSlug, title: agentTaskTitle },
        },
      },
    });
    expect(mcpRes.ok()).toBe(true);
    const mcpBody = (await mcpRes.json()) as { result: { isError?: boolean } };
    expect(mcpBody.result.isError).toBeFalsy();

    // Verify the owner's own open browser tab live-refreshes to show the agent's task
    await expect(page.locator('.task-card', { hasText: agentTaskTitle })).toBeVisible({
      timeout: 15000,
    });

    // 6. Disconnect the OAuth app from Profile Settings
    await page.goto('/profile');
    await expect(page.locator('td', { hasText: `Claude E2E ${uid}` })).toBeVisible();
    page.once('dialog', (d) => d.accept());
    await page
      .locator('tr', { hasText: `Claude E2E ${uid}` })
      .locator('button:has-text("Disconnect")')
      .click();
    await expect(page.locator('td', { hasText: `Claude E2E ${uid}` })).toHaveCount(0, {
      timeout: 10000,
    });

    // Disconnected token is now rejected with 401
    const afterDisconnect = await request.post('/api/mcp', {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tok.access_token}`,
      },
      data: { jsonrpc: '2.0', id: 2, method: 'ping' },
    });
    expect(afterDisconnect.status()).toBe(401);
  });

  test('unauthenticated /oauth/authorize redirects to login and returns to consent screen', async ({
    page,
    request,
  }) => {
    const uid = Date.now();
    const regRes = await request.post('/oauth/register', {
      data: {
        client_name: `Return Agent ${uid}`,
        redirect_uris: ['http://127.0.0.1:49998/cb'],
      },
    });
    const client = (await regRes.json()) as { client_id: string };
    const challenge = createHash('sha256')
      .update(`v-${uid}-${'y'.repeat(35)}`)
      .digest('base64url');
    const authUrl = `/oauth/authorize?client_id=${encodeURIComponent(client.client_id)}&redirect_uri=${encodeURIComponent('http://127.0.0.1:49998/cb')}&response_type=code&code_challenge=${challenge}&code_challenge_method=S256&state=ret1`;

    // Visit consent while logged out → sent to /login?redirect=...
    await page.goto(authUrl);
    await expect(page).toHaveURL(/\/login\?redirect=/);

    // Register via the preserved redirect link → lands right back on consent screen!
    await page.click('main a:has-text("Register")');
    await expect(page).toHaveURL(/\/register\?redirect=/);
    await page.fill('#displayName', `OAuth New ${uid}`);
    await page.fill('#email', `oauth-new-${uid}@example.com`);
    await page.fill('#password', 'Password123!');
    await page.fill('#confirmPassword', 'Password123!');
    await page.click('button[type="submit"]');

    await expect(page.locator('h1')).toContainText('Authorize AI Agent', { timeout: 15000 });
    await expect(page.locator('.oauth-consent-card')).toContainText(`Return Agent ${uid}`);
  });
});
