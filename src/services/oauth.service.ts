import { timingSafeEqual } from 'node:crypto';
import { nanoid } from 'nanoid';
import { db } from '../config/database';
import type { AuthUser } from '../middleware/auth';
import { NotFoundError, ValidationError } from '../utils/errors';

export const OAUTH_SUPPORTED_SCOPES = ['mcp:tools'] as const;
const DEFAULT_SCOPE = 'mcp:tools';
const AUTH_CODE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

const SAFE_CUSTOM_SCHEMES = new Set([
  'claude:',
  'cursor:',
  'vscode:',
  'vscode-insiders:',
  'windsurf:',
  'zed:',
]);

export interface OAuthClient {
  clientId: string;
  clientName: string;
  redirectUris: string[];
  tokenEndpointAuthMethod: string;
  createdAt: Date;
}

export interface OAuthGrantSummary {
  id: string;
  clientId: string;
  clientName: string;
  scope: string;
  lastUsedAt: Date | null;
  createdAt: Date;
  accessExpiresAt: Date;
}

export interface OAuthTokenResponse {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  scope: string;
}

function sha256Hex(value: string): string {
  return new Bun.CryptoHasher('sha256').update(value).digest('hex');
}

function sha256Base64Url(value: string): string {
  return new Bun.CryptoHasher('sha256').update(value).digest('base64url');
}

function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function isLoopbackHost(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]' ||
    hostname === '::1'
  );
}

export function isAllowedRedirectUri(rawUri: string): boolean {
  try {
    const parsed = new URL(rawUri);
    if (parsed.hash) return false;
    if (parsed.protocol === 'https:') return true;
    if (parsed.protocol === 'http:') return isLoopbackHost(parsed.hostname);
    return SAFE_CUSTOM_SCHEMES.has(parsed.protocol);
  } catch {
    return false;
  }
}

function normalizeScope(rawScope: string | null | undefined): string {
  if (!rawScope?.trim()) return DEFAULT_SCOPE;
  const requested = rawScope
    .trim()
    .split(/\s+/)
    .filter((s) => (OAUTH_SUPPORTED_SCOPES as readonly string[]).includes(s));
  return requested.length > 0 ? [...new Set(requested)].join(' ') : DEFAULT_SCOPE;
}

function mapClient(row: {
  client_id: string;
  client_name: string;
  redirect_uris: string;
  token_endpoint_auth_method: string;
  created_at: string;
}): OAuthClient {
  let redirectUris: string[] = [];
  try {
    const parsed = JSON.parse(row.redirect_uris);
    if (Array.isArray(parsed))
      redirectUris = parsed.filter((u): u is string => typeof u === 'string');
  } catch {
    redirectUris = [];
  }
  return {
    clientId: row.client_id,
    clientName: row.client_name,
    redirectUris,
    tokenEndpointAuthMethod: row.token_endpoint_auth_method,
    createdAt: new Date(row.created_at),
  };
}

export class OAuthService {
  /** RFC 7591 Dynamic Client Registration (public PKCE clients only). */
  registerClient(input: {
    clientName?: string;
    redirectUris: string[];
    tokenEndpointAuthMethod?: string;
  }): OAuthClient {
    const uris = [...new Set((input.redirectUris || []).map((u) => u.trim()).filter(Boolean))];
    if (uris.length === 0) {
      throw new ValidationError('At least one redirect_uri is required');
    }
    for (const uri of uris) {
      if (!isAllowedRedirectUri(uri)) {
        throw new ValidationError(`Invalid or disallowed redirect_uri: ${uri}`);
      }
    }
    const clientName = (input.clientName || 'MCP Client').trim().slice(0, 100) || 'MCP Client';
    const authMethod =
      input.tokenEndpointAuthMethod === 'none' || !input.tokenEndpointAuthMethod ? 'none' : null;
    if (!authMethod) {
      throw new ValidationError('Only token_endpoint_auth_method="none" (PKCE) is supported');
    }

    const clientId = `cdc_${nanoid(24)}`;
    const now = new Date().toISOString();
    db.query(
      `INSERT INTO oauth_clients (client_id, client_name, redirect_uris, token_endpoint_auth_method, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(clientId, clientName, JSON.stringify(uris), authMethod, now);

    return {
      clientId,
      clientName,
      redirectUris: uris,
      tokenEndpointAuthMethod: authMethod,
      createdAt: new Date(now),
    };
  }

  getClient(clientId: string): OAuthClient | null {
    const row = db.query('SELECT * FROM oauth_clients WHERE client_id = ?').get(clientId) as
      | {
          client_id: string;
          client_name: string;
          redirect_uris: string;
          token_endpoint_auth_method: string;
          created_at: string;
        }
      | undefined;
    return row ? mapClient(row) : null;
  }

  isValidRedirectUri(client: OAuthClient, redirectUri: string): boolean {
    return client.redirectUris.includes(redirectUri);
  }

  createAuthorizationCode(input: {
    clientId: string;
    userId: string;
    redirectUri: string;
    codeChallenge: string;
    scope?: string;
    resource?: string | null;
  }): string {
    const client = this.getClient(input.clientId);
    if (!client) throw new ValidationError('Unknown client_id');
    if (!this.isValidRedirectUri(client, input.redirectUri)) {
      throw new ValidationError('Invalid redirect_uri for client');
    }
    if (
      !input.codeChallenge ||
      input.codeChallenge.length < 43 ||
      input.codeChallenge.length > 128
    ) {
      throw new ValidationError('Invalid PKCE code_challenge');
    }

    const code = `cdac_${nanoid(32)}`;
    const now = Date.now();
    const expiresAt = new Date(now + AUTH_CODE_TTL_MS).toISOString();
    const scope = normalizeScope(input.scope);

    db.query(
      `INSERT INTO oauth_codes
       (code_hash, client_id, user_id, redirect_uri, code_challenge, scope, resource, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      sha256Hex(code),
      input.clientId,
      input.userId,
      input.redirectUri,
      input.codeChallenge,
      scope,
      input.resource?.trim() || null,
      expiresAt,
      new Date(now).toISOString()
    );

    return code;
  }

  exchangeAuthorizationCode(input: {
    code: string;
    clientId: string;
    redirectUri: string;
    codeVerifier: string;
    resource?: string | null;
  }): OAuthTokenResponse {
    if (!input.code || !input.codeVerifier || !input.clientId || !input.redirectUri) {
      throw new ValidationError('Missing required token exchange parameters');
    }
    if (input.codeVerifier.length < 43 || input.codeVerifier.length > 128) {
      throw new ValidationError('Invalid code_verifier length');
    }

    const codeHash = sha256Hex(input.code);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    const tx = db.transaction((): OAuthTokenResponse => {
      const row = db.query('SELECT * FROM oauth_codes WHERE code_hash = ?').get(codeHash) as
        | {
            code_hash: string;
            client_id: string;
            user_id: string;
            redirect_uri: string;
            code_challenge: string;
            scope: string;
            resource: string | null;
            expires_at: string;
            used_at: string | null;
          }
        | undefined;

      if (!row || row.used_at || row.expires_at <= nowIso) {
        throw new ValidationError('Invalid or expired authorization code');
      }
      if (row.client_id !== input.clientId || row.redirect_uri !== input.redirectUri) {
        throw new ValidationError('Authorization code mismatch');
      }
      const reqResource = input.resource?.trim() || null;
      if (row.resource && reqResource && row.resource !== reqResource) {
        throw new ValidationError('Resource indicator mismatch');
      }

      const computedChallenge = sha256Base64Url(input.codeVerifier);
      if (!constantTimeEqual(computedChallenge, row.code_challenge)) {
        throw new ValidationError('Invalid PKCE code_verifier');
      }

      db.query('UPDATE oauth_codes SET used_at = ? WHERE code_hash = ?').run(nowIso, codeHash);

      return this.issueTokenPair(
        row.client_id,
        row.user_id,
        row.scope,
        row.resource ?? reqResource,
        nowMs
      );
    });

    return tx.immediate();
  }

  refreshAccessToken(input: {
    refreshToken: string;
    clientId?: string;
    resource?: string | null;
  }): OAuthTokenResponse {
    if (!input.refreshToken?.startsWith('cdr_')) {
      throw new ValidationError('Invalid refresh token');
    }

    const refreshHash = sha256Hex(input.refreshToken);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    const tx = db.transaction((): OAuthTokenResponse | { replayRevoked: true } => {
      const row = db
        .query('SELECT * FROM oauth_tokens WHERE refresh_token_hash = ?')
        .get(refreshHash) as
        | {
            id: string;
            client_id: string;
            user_id: string;
            scope: string;
            resource: string | null;
            refresh_expires_at: string;
            revoked_at: string | null;
          }
        | undefined;

      if (!row) throw new ValidationError('Invalid refresh token');
      if (input.clientId && row.client_id !== input.clientId) {
        throw new ValidationError('Refresh token client mismatch');
      }
      if (row.revoked_at) {
        // Replay detection: revoke all active grants for this user + client.
        // Return a flag so the transaction COMMITS instead of rolling back.
        db.query(
          'UPDATE oauth_tokens SET revoked_at = ? WHERE user_id = ? AND client_id = ? AND revoked_at IS NULL'
        ).run(nowIso, row.user_id, row.client_id);
        return { replayRevoked: true };
      }
      if (row.refresh_expires_at <= nowIso) {
        throw new ValidationError('Refresh token has expired');
      }
      const reqResource = input.resource?.trim() || null;
      if (row.resource && reqResource && row.resource !== reqResource) {
        throw new ValidationError('Resource indicator mismatch');
      }

      db.query('UPDATE oauth_tokens SET revoked_at = ? WHERE id = ?').run(nowIso, row.id);
      return this.issueTokenPair(
        row.client_id,
        row.user_id,
        row.scope,
        row.resource ?? reqResource,
        nowMs
      );
    });

    const result = tx.immediate();
    if ('replayRevoked' in result) {
      throw new ValidationError('Refresh token has been revoked');
    }
    return result;
  }

  private issueTokenPair(
    clientId: string,
    userId: string,
    scope: string,
    resource: string | null,
    nowMs: number
  ): OAuthTokenResponse {
    const id = nanoid();
    const accessToken = `cdo_${nanoid(32)}`;
    const refreshToken = `cdr_${nanoid(40)}`;
    const createdAt = new Date(nowMs).toISOString();
    const accessExpiresAt = new Date(nowMs + ACCESS_TOKEN_TTL_MS).toISOString();
    const refreshExpiresAt = new Date(nowMs + REFRESH_TOKEN_TTL_MS).toISOString();

    db.query(
      `INSERT INTO oauth_tokens
       (id, client_id, user_id, access_token_hash, refresh_token_hash, scope, resource, access_expires_at, refresh_expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      clientId,
      userId,
      sha256Hex(accessToken),
      sha256Hex(refreshToken),
      scope,
      resource,
      accessExpiresAt,
      refreshExpiresAt,
      createdAt
    );

    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: Math.floor(ACCESS_TOKEN_TTL_MS / 1000),
      refresh_token: refreshToken,
      scope,
    };
  }

  authenticateAccessToken(token: string, expectedResource?: string): AuthUser | null {
    if (!token.startsWith('cdo_')) return null;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    const row = db
      .query(
        `SELECT t.id as token_id, t.resource, t.access_expires_at, t.last_used_at,
                u.id, u.display_name, u.email, u.avatar_seed
         FROM oauth_tokens t
         JOIN users u ON u.id = t.user_id
         WHERE t.access_token_hash = ? AND t.revoked_at IS NULL`
      )
      .get(sha256Hex(token)) as
      | {
          token_id: string;
          resource: string | null;
          access_expires_at: string;
          last_used_at: string | null;
          id: string;
          display_name: string;
          email: string;
          avatar_seed: string;
        }
      | undefined;

    if (!row) return null;
    if (row.access_expires_at <= nowIso) return null;
    if (row.resource && expectedResource && row.resource !== expectedResource) return null;

    const oneMinuteAgo = nowMs - 60_000;
    if (!row.last_used_at || new Date(row.last_used_at).getTime() < oneMinuteAgo) {
      db.query('UPDATE oauth_tokens SET last_used_at = ? WHERE id = ?').run(nowIso, row.token_id);
    }

    return {
      id: row.id,
      displayName: row.display_name,
      email: row.email,
      avatarSeed: row.avatar_seed,
    };
  }

  /** RFC 7009 token revocation (no-op for unknown tokens per spec). */
  revokeToken(rawToken: string): void {
    if (!rawToken) return;
    const hash = sha256Hex(rawToken);
    const nowIso = new Date().toISOString();
    db.query(
      `UPDATE oauth_tokens SET revoked_at = ?
       WHERE (access_token_hash = ? OR refresh_token_hash = ?) AND revoked_at IS NULL`
    ).run(nowIso, hash, hash);
  }

  listActiveGrantsForUser(userId: string): OAuthGrantSummary[] {
    const nowIso = new Date().toISOString();
    const rows = db
      .query(
        `SELECT t.id, t.client_id, c.client_name, t.scope, t.last_used_at, t.created_at, t.access_expires_at
         FROM oauth_tokens t
         JOIN oauth_clients c ON c.client_id = t.client_id
         WHERE t.user_id = ? AND t.revoked_at IS NULL AND t.refresh_expires_at > ?
         ORDER BY t.created_at DESC`
      )
      .all(userId, nowIso) as Array<{
      id: string;
      client_id: string;
      client_name: string;
      scope: string;
      last_used_at: string | null;
      created_at: string;
      access_expires_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      clientId: r.client_id,
      clientName: r.client_name,
      scope: r.scope,
      lastUsedAt: r.last_used_at ? new Date(r.last_used_at) : null,
      createdAt: new Date(r.created_at),
      accessExpiresAt: new Date(r.access_expires_at),
    }));
  }

  revokeGrantForUser(userId: string, tokenId: string): void {
    const row = db.query('SELECT user_id FROM oauth_tokens WHERE id = ?').get(tokenId) as
      | { user_id: string }
      | undefined;
    if (!row || row.user_id !== userId) throw new NotFoundError('OAuth connection');
    db.query('UPDATE oauth_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(
      new Date().toISOString(),
      tokenId
    );
  }

  revokeAllForUser(userId: string): void {
    db.query('UPDATE oauth_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(
      new Date().toISOString(),
      userId
    );
  }

  purgeExpired(): void {
    const nowIso = new Date().toISOString();
    db.query('DELETE FROM oauth_codes WHERE expires_at <= ? OR used_at IS NOT NULL').run(nowIso);
    db.query('DELETE FROM oauth_tokens WHERE refresh_expires_at <= ?').run(nowIso);
  }
}

export const oauthService = new OAuthService();
