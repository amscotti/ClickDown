import { ErrorPage } from '../components/error';
import { Layout } from '../components/layout';
import { OAuthConsentPage } from '../components/pages/oauth-consent';
import { getSessionFromRequest } from '../middleware/auth';
import { OAUTH_SUPPORTED_SCOPES, oauthService } from '../services/oauth.service';
import { externalOrigin, securityHeaders } from '../utils/html';
import { clientIp, parseFormData } from '../utils/http';
import { checkRateLimit } from '../utils/rate-limit';

function json(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      Pragma: 'no-cache',
      ...extraHeaders,
    },
  });
}

function redirectWithParams(baseUri: string, params: Record<string, string>): Response {
  const target = new URL(baseUri);
  for (const [k, v] of Object.entries(params)) {
    if (v) target.searchParams.set(k, v);
  }
  return new Response('', {
    status: 302,
    headers: { Location: target.toString() },
  });
}

async function parseTokenBody(req: Request): Promise<Record<string, string>> {
  const contentType = req.headers.get('Content-Type') ?? '';
  if (contentType.includes('application/json')) {
    const body = (await req.json()) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(body ?? {})) {
      if (typeof v === 'string') out[k] = v;
    }
    return out;
  }
  return parseFormData(req);
}

/**
 * OAuth 2.1 endpoints that are called directly by MCP clients (no browser cookie,
 * no Origin header) — wired before the CSRF gate in `src/index.tsx`.
 */
export async function handleOAuthPublicRoutes(
  req: Request,
  url: URL,
  method: string
): Promise<Response | null> {
  const origin = externalOrigin(req);

  // RFC 9728 Protected Resource Metadata
  if (
    (url.pathname === '/.well-known/oauth-protected-resource' ||
      url.pathname === '/.well-known/oauth-protected-resource/api/mcp') &&
    method === 'GET'
  ) {
    return json({
      resource: `${origin}/api/mcp`,
      authorization_servers: [origin],
      scopes_supported: [...OAUTH_SUPPORTED_SCOPES],
      bearer_methods_supported: ['header'],
    });
  }

  // RFC 8414 Authorization Server Metadata
  if (url.pathname === '/.well-known/oauth-authorization-server' && method === 'GET') {
    return json({
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/oauth/token`,
      registration_endpoint: `${origin}/oauth/register`,
      revocation_endpoint: `${origin}/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: [...OAUTH_SUPPORTED_SCOPES],
    });
  }

  // RFC 7591 Dynamic Client Registration
  if (url.pathname === '/oauth/register' && method === 'POST') {
    if (!checkRateLimit(`oauth-register:${clientIp(req)}`, { max: 30 })) {
      return json({ error: 'too_many_requests', error_description: 'Rate limit exceeded' }, 429);
    }
    try {
      const body = (await req.json()) as {
        client_name?: string;
        redirect_uris?: unknown;
        token_endpoint_auth_method?: string;
      };
      if (!Array.isArray(body?.redirect_uris)) {
        return json(
          { error: 'invalid_client_metadata', error_description: 'redirect_uris array required' },
          400
        );
      }
      const redirectUris = body.redirect_uris.filter((u): u is string => typeof u === 'string');
      const client = oauthService.registerClient({
        clientName: typeof body.client_name === 'string' ? body.client_name : undefined,
        redirectUris,
        tokenEndpointAuthMethod:
          typeof body.token_endpoint_auth_method === 'string'
            ? body.token_endpoint_auth_method
            : 'none',
      });
      return json(
        {
          client_id: client.clientId,
          client_name: client.clientName,
          redirect_uris: client.redirectUris,
          token_endpoint_auth_method: client.tokenEndpointAuthMethod,
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
        },
        201
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Invalid client registration';
      return json({ error: 'invalid_client_metadata', error_description: msg }, 400);
    }
  }

  // OAuth 2.1 Token Endpoint (authorization_code + refresh_token)
  if (url.pathname === '/oauth/token' && method === 'POST') {
    if (!checkRateLimit(`oauth-token:${clientIp(req)}`, { max: 60 })) {
      return json({ error: 'too_many_requests', error_description: 'Rate limit exceeded' }, 429);
    }
    try {
      const data = await parseTokenBody(req);
      const grantType = data.grant_type;
      if (grantType === 'authorization_code') {
        const tokens = oauthService.exchangeAuthorizationCode({
          code: data.code || '',
          clientId: data.client_id || '',
          redirectUri: data.redirect_uri || '',
          codeVerifier: data.code_verifier || '',
          resource: data.resource || null,
        });
        return json(tokens, 200);
      }
      if (grantType === 'refresh_token') {
        const tokens = oauthService.refreshAccessToken({
          refreshToken: data.refresh_token || '',
          clientId: data.client_id || undefined,
          resource: data.resource || null,
        });
        return json(tokens, 200);
      }
      return json(
        { error: 'unsupported_grant_type', error_description: 'Unsupported grant_type' },
        400
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Invalid token request';
      return json({ error: 'invalid_grant', error_description: msg }, 400);
    }
  }

  // RFC 7009 Token Revocation Endpoint
  if (url.pathname === '/oauth/revoke' && method === 'POST') {
    if (!checkRateLimit(`oauth-revoke:${clientIp(req)}`, { max: 60 })) {
      return json({ error: 'too_many_requests', error_description: 'Rate limit exceeded' }, 429);
    }
    try {
      const data = await parseTokenBody(req);
      if (data.token) oauthService.revokeToken(data.token);
      return new Response('', { status: 200, headers: { 'Cache-Control': 'no-store' } });
    } catch {
      return new Response('', { status: 200, headers: { 'Cache-Control': 'no-store' } });
    }
  }

  return null;
}

/**
 * Browser-facing OAuth authorization endpoint (session-authenticated & CSRF-protected).
 */
export async function handleOAuthAuthorizeRoutes(
  req: Request,
  url: URL,
  method: string
): Promise<Response | null> {
  if (url.pathname !== '/oauth/authorize') return null;

  if (method === 'GET') {
    const clientId = url.searchParams.get('client_id') || '';
    const redirectUri = url.searchParams.get('redirect_uri') || '';
    const responseType = url.searchParams.get('response_type') || '';
    const codeChallenge = url.searchParams.get('code_challenge') || '';
    const codeChallengeMethod = url.searchParams.get('code_challenge_method') || '';
    const state = url.searchParams.get('state') || '';
    const scope = url.searchParams.get('scope') || 'mcp:tools';
    const resource = url.searchParams.get('resource') || '';

    const client = oauthService.getClient(clientId);
    if (!client || !oauthService.isValidRedirectUri(client, redirectUri)) {
      const html = await (
        <Layout title="Invalid OAuth Request">
          <ErrorPage error="Unknown client or invalid redirect_uri." />
        </Layout>
      );
      return new Response(html, { status: 400, headers: { 'Content-Type': 'text/html' } });
    }

    if (responseType !== 'code') {
      return redirectWithParams(redirectUri, {
        error: 'unsupported_response_type',
        state,
      });
    }
    if (codeChallengeMethod !== 'S256' || codeChallenge.length < 43) {
      return redirectWithParams(redirectUri, {
        error: 'invalid_request',
        error_description: 'PKCE with S256 is required',
        state,
      });
    }

    const user = getSessionFromRequest(req);
    if (!user) {
      const returnPath = `${url.pathname}${url.search}`;
      return new Response('', {
        status: 302,
        headers: { Location: `/login?redirect=${encodeURIComponent(returnPath)}` },
      });
    }

    const html = await (
      <Layout title="Authorize AI Agent" user={user}>
        <OAuthConsentPage
          clientName={client.clientName}
          clientId={client.clientId}
          redirectUri={redirectUri}
          codeChallenge={codeChallenge}
          codeChallengeMethod={codeChallengeMethod}
          scope={scope}
          state={state}
          resource={resource}
          userDisplayName={user.displayName}
          userEmail={user.email}
        />
      </Layout>
    );
    // Allow this consent form's POST 302 redirect to reach the validated client callback origin.
    const baseCsp = securityHeaders()['Content-Security-Policy'] ?? '';
    let formActionTarget = "'self'";
    try {
      const cb = new URL(redirectUri);
      formActionTarget =
        cb.protocol === 'http:' || cb.protocol === 'https:'
          ? `'self' ${cb.origin}`
          : `'self' ${cb.protocol}`;
    } catch {
      formActionTarget = "'self'";
    }
    const oauthCsp = baseCsp.replace("form-action 'self'", `form-action ${formActionTarget}`);
    return new Response(html, {
      headers: { 'Content-Type': 'text/html', 'Content-Security-Policy': oauthCsp },
    });
  }

  if (method === 'POST') {
    const user = getSessionFromRequest(req);
    if (!user) {
      return new Response('Unauthorized', { status: 401 });
    }

    const data = await parseFormData(req);
    const clientId = data.client_id || '';
    const redirectUri = data.redirect_uri || '';
    const codeChallenge = data.code_challenge || '';
    const codeChallengeMethod = data.code_challenge_method || '';
    const scope = data.scope || 'mcp:tools';
    const state = data.state || '';
    const resource = data.resource || '';
    const decision = data.decision || 'deny';

    const client = oauthService.getClient(clientId);
    if (!client || !oauthService.isValidRedirectUri(client, redirectUri)) {
      const html = await (
        <Layout title="Invalid OAuth Request" user={user}>
          <ErrorPage error="Unknown client or invalid redirect_uri." />
        </Layout>
      );
      return new Response(html, { status: 400, headers: { 'Content-Type': 'text/html' } });
    }

    if (decision !== 'approve') {
      return redirectWithParams(redirectUri, {
        error: 'access_denied',
        state,
      });
    }

    if (codeChallengeMethod !== 'S256' || codeChallenge.length < 43) {
      return redirectWithParams(redirectUri, {
        error: 'invalid_request',
        error_description: 'PKCE with S256 is required',
        state,
      });
    }

    const code = oauthService.createAuthorizationCode({
      clientId,
      userId: user.id,
      redirectUri,
      codeChallenge,
      scope,
      resource: resource || null,
    });

    return redirectWithParams(redirectUri, { code, state });
  }

  return null;
}
