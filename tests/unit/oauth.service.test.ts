import { beforeEach, describe, expect, mock, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { createTestDatabase } from '../test-helper';

const testDb = createTestDatabase();
mock.module('../../src/config/database', () => ({ db: testDb }));

import { isAllowedRedirectUri, oauthService } from '../../src/services/oauth.service';
import { userService } from '../../src/services/user.service';

const PASSWORD = 'Password123!';
const VERIFIER = 'a'.repeat(43);
const CHALLENGE = createHash('sha256').update(VERIFIER).digest('base64url');

describe('OAuthService', () => {
  let userId = '';

  beforeEach(async () => {
    testDb.run('DELETE FROM oauth_tokens');
    testDb.run('DELETE FROM oauth_codes');
    testDb.run('DELETE FROM oauth_clients');
    testDb.run('DELETE FROM sessions');
    testDb.run('DELETE FROM users');

    const res = await userService.register({
      email: 'oauth@example.com',
      password: PASSWORD,
      displayName: 'OAuth User',
    });
    userId = res.user.id;
  });

  test('validates allowed and disallowed redirect URIs', () => {
    expect(isAllowedRedirectUri('http://127.0.0.1:41234/callback')).toBe(true);
    expect(isAllowedRedirectUri('http://localhost:8080/cb')).toBe(true);
    expect(isAllowedRedirectUri('https://example.com/oauth/callback')).toBe(true);
    expect(isAllowedRedirectUri('cursor://oauth/callback')).toBe(true);
    expect(isAllowedRedirectUri('http://evil.example.com/cb')).toBe(false);
    expect(isAllowedRedirectUri('javascript:alert(1)')).toBe(false);
    expect(isAllowedRedirectUri('https://example.com/cb#frag')).toBe(false);
  });

  test('registers client, exchanges code with PKCE S256, and authenticates access token', () => {
    const client = oauthService.registerClient({
      clientName: 'Claude Code',
      redirectUris: ['http://127.0.0.1:54321/callback'],
    });
    expect(client.clientId.startsWith('cdc_')).toBe(true);

    const code = oauthService.createAuthorizationCode({
      clientId: client.clientId,
      userId,
      redirectUri: 'http://127.0.0.1:54321/callback',
      codeChallenge: CHALLENGE,
      scope: 'mcp:tools',
      resource: 'http://localhost:3000/api/mcp',
    });

    const tokens = oauthService.exchangeAuthorizationCode({
      code,
      clientId: client.clientId,
      redirectUri: 'http://127.0.0.1:54321/callback',
      codeVerifier: VERIFIER,
      resource: 'http://localhost:3000/api/mcp',
    });
    expect(tokens.access_token.startsWith('cdo_')).toBe(true);
    expect(tokens.refresh_token.startsWith('cdr_')).toBe(true);

    const user = oauthService.authenticateAccessToken(
      tokens.access_token,
      'http://localhost:3000/api/mcp'
    );
    expect(user?.id).toBe(userId);

    // Wrong resource indicator is rejected
    expect(
      oauthService.authenticateAccessToken(tokens.access_token, 'http://other.host/api/mcp')
    ).toBeNull();
  });

  test('rejects wrong PKCE verifier and code replay', () => {
    const client = oauthService.registerClient({
      clientName: 'Test Agent',
      redirectUris: ['http://localhost:9000/cb'],
    });
    const code = oauthService.createAuthorizationCode({
      clientId: client.clientId,
      userId,
      redirectUri: 'http://localhost:9000/cb',
      codeChallenge: CHALLENGE,
    });

    expect(() =>
      oauthService.exchangeAuthorizationCode({
        code,
        clientId: client.clientId,
        redirectUri: 'http://localhost:9000/cb',
        codeVerifier: 'b'.repeat(43),
      })
    ).toThrow();

    // Valid exchange succeeds once
    oauthService.exchangeAuthorizationCode({
      code,
      clientId: client.clientId,
      redirectUri: 'http://localhost:9000/cb',
      codeVerifier: VERIFIER,
    });

    // Replay is rejected
    expect(() =>
      oauthService.exchangeAuthorizationCode({
        code,
        clientId: client.clientId,
        redirectUri: 'http://localhost:9000/cb',
        codeVerifier: VERIFIER,
      })
    ).toThrow();
  });

  test('rotates refresh tokens and detects replay', () => {
    const client = oauthService.registerClient({
      clientName: 'Rotating Agent',
      redirectUris: ['http://localhost:9000/cb'],
    });
    const code = oauthService.createAuthorizationCode({
      clientId: client.clientId,
      userId,
      redirectUri: 'http://localhost:9000/cb',
      codeChallenge: CHALLENGE,
    });
    const pair1 = oauthService.exchangeAuthorizationCode({
      code,
      clientId: client.clientId,
      redirectUri: 'http://localhost:9000/cb',
      codeVerifier: VERIFIER,
    });

    const pair2 = oauthService.refreshAccessToken({
      refreshToken: pair1.refresh_token,
      clientId: client.clientId,
    });
    expect(oauthService.authenticateAccessToken(pair1.access_token)).toBeNull();
    expect(oauthService.authenticateAccessToken(pair2.access_token)?.id).toBe(userId);

    // Replaying old refresh token revokes the rotated descendant too
    expect(() =>
      oauthService.refreshAccessToken({
        refreshToken: pair1.refresh_token,
        clientId: client.clientId,
      })
    ).toThrow();
    expect(oauthService.authenticateAccessToken(pair2.access_token)).toBeNull();
  });

  test('revokeToken revokes access or refresh tokens and ignores unknown tokens', () => {
    const client = oauthService.registerClient({
      clientName: 'Revoke Agent',
      redirectUris: ['http://localhost:9000/cb'],
    });
    const code1 = oauthService.createAuthorizationCode({
      clientId: client.clientId,
      userId,
      redirectUri: 'http://localhost:9000/cb',
      codeChallenge: CHALLENGE,
    });
    const pair1 = oauthService.exchangeAuthorizationCode({
      code: code1,
      clientId: client.clientId,
      redirectUri: 'http://localhost:9000/cb',
      codeVerifier: VERIFIER,
    });
    oauthService.revokeToken(pair1.access_token);
    expect(oauthService.authenticateAccessToken(pair1.access_token)).toBeNull();

    const code2 = oauthService.createAuthorizationCode({
      clientId: client.clientId,
      userId,
      redirectUri: 'http://localhost:9000/cb',
      codeChallenge: CHALLENGE,
    });
    const pair2 = oauthService.exchangeAuthorizationCode({
      code: code2,
      clientId: client.clientId,
      redirectUri: 'http://localhost:9000/cb',
      codeVerifier: VERIFIER,
    });
    oauthService.revokeToken(pair2.refresh_token);
    expect(oauthService.authenticateAccessToken(pair2.access_token)).toBeNull();

    // Unknown token is a no-op per RFC 7009
    expect(() => oauthService.revokeToken('cdo_unknown_token')).not.toThrow();
    expect(() => oauthService.revokeToken('')).not.toThrow();
  });

  test('lists active grants, enforces owner scoping on revokeGrantForUser, revokeAllForUser, and purgeExpired', async () => {
    const other = await userService.register({
      email: 'other-oauth@example.com',
      password: PASSWORD,
      displayName: 'Other User',
    });
    const client = oauthService.registerClient({
      clientName: 'Scoped Agent',
      redirectUris: ['http://localhost:9000/cb'],
    });
    const makePair = () => {
      const code = oauthService.createAuthorizationCode({
        clientId: client.clientId,
        userId,
        redirectUri: 'http://localhost:9000/cb',
        codeChallenge: CHALLENGE,
      });
      return oauthService.exchangeAuthorizationCode({
        code,
        clientId: client.clientId,
        redirectUri: 'http://localhost:9000/cb',
        codeVerifier: VERIFIER,
      });
    };

    const p1 = makePair();
    const p2 = makePair();
    const grants = oauthService.listActiveGrantsForUser(userId);
    expect(grants).toHaveLength(2);
    expect(grants[0]?.clientName).toBe('Scoped Agent');
    expect(oauthService.listActiveGrantsForUser(other.user.id)).toHaveLength(0);

    // Other user cannot revoke userId's grant
    const g0 = grants[0];
    if (!g0) throw new Error('Expected active grant');
    expect(() => oauthService.revokeGrantForUser(other.user.id, g0.id)).toThrow(
      /OAuth connection not found/
    );

    // Owner revokes one grant
    oauthService.revokeGrantForUser(userId, g0.id);
    expect(oauthService.listActiveGrantsForUser(userId)).toHaveLength(1);

    // revokeAllForUser revokes the rest
    oauthService.revokeAllForUser(userId);
    expect(oauthService.listActiveGrantsForUser(userId)).toHaveLength(0);
    expect(oauthService.authenticateAccessToken(p1.access_token)).toBeNull();
    expect(oauthService.authenticateAccessToken(p2.access_token)).toBeNull();

    // purgeExpired removes used/expired codes and expired tokens
    const past = new Date(Date.now() - 60_000).toISOString();
    testDb
      .prepare('UPDATE oauth_tokens SET refresh_expires_at = ? WHERE user_id = ?')
      .run(past, userId);
    oauthService.purgeExpired();
    const remainingCodes = testDb.prepare('SELECT COUNT(*) as c FROM oauth_codes').get() as {
      c: number;
    };
    const remainingTokens = testDb
      .prepare('SELECT COUNT(*) as c FROM oauth_tokens WHERE user_id = ?')
      .get(userId) as { c: number };
    expect(remainingCodes.c).toBe(0);
    expect(remainingTokens.c).toBe(0);
  });
});
