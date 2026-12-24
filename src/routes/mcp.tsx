import { handleMcpPayload } from '../mcp/server';
import { oauthService } from '../services/oauth.service';
import { tokenService } from '../services/token.service';
import { externalOrigin } from '../utils/html';
import { clientIp } from '../utils/http';
import { logError } from '../utils/logger';
import { checkRateLimit } from '../utils/rate-limit';

const MCP_MAX_BODY = 256 * 1024; // 256KB — generous for batched JSON-RPC.

function json(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
  });
}

function unauthorized(req: Request, message: string): Response {
  const origin = externalOrigin(req);
  return json({ jsonrpc: '2.0', id: null, error: { code: -32001, message } }, 401, {
    'WWW-Authenticate': `Bearer realm="clickdown-mcp", resource_metadata="${origin}/.well-known/oauth-protected-resource", scope="mcp:tools"`,
  });
}

/**
 * MCP Streamable HTTP endpoint (POST /api/mcp).
 *
 * Authentication accepts either:
 *   1. OAuth 2.1 access token (`cdo_...`, recommended — automatic browser consent + PKCE)
 *   2. Personal API token (`cd_...`, optional — created in Profile → API Tokens)
 *
 * Bearer tokens are never sent ambiently by browsers, so standard cookie CSRF
 * checks don't apply. However, if an `Origin` header is present, it must match
 * `externalOrigin(req)` to defend against DNS rebinding on localhost/LAN.
 */
export async function handleMcpRoute(
  req: Request,
  url: URL,
  method: string
): Promise<Response | null> {
  if (url.pathname !== '/api/mcp') return null;

  // DNS rebinding protection: CLI/desktop MCP clients omit Origin, while
  // browser requests include it and must match this server's origin.
  const originHeader = req.headers.get('Origin');
  if (originHeader && originHeader !== externalOrigin(req)) {
    return json(
      { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Cross-origin MCP rejected' } },
      403
    );
  }

  if (method === 'GET') {
    // SSE streams are not supported; clients must use POST request/response.
    return json(
      { jsonrpc: '2.0', id: null, error: { code: -32601, message: 'Use POST for MCP requests' } },
      405,
      { Allow: 'POST' }
    );
  }
  if (method !== 'POST') {
    return json(
      { jsonrpc: '2.0', id: null, error: { code: -32601, message: 'Method not allowed' } },
      405,
      { Allow: 'POST' }
    );
  }

  // ─── Auth ──────────────────────────────────────────────────────────────
  const authHeader = req.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    if (!checkRateLimit(`mcp-unauth:${clientIp(req)}`, { max: 30 })) {
      return json(
        { jsonrpc: '2.0', id: null, error: { code: -32002, message: 'Rate limit exceeded' } },
        429
      );
    }
    return unauthorized(
      req,
      'Missing bearer token. Connect via OAuth or create a personal API token in Profile Settings.'
    );
  }
  const bearer = authHeader.slice(7).trim();
  const expectedResource = `${externalOrigin(req)}/api/mcp`;
  const user = bearer.startsWith('cdo_')
    ? oauthService.authenticateAccessToken(bearer, expectedResource)
    : tokenService.authenticate(bearer);
  if (!user) {
    if (!checkRateLimit(`mcp-auth-fail:${clientIp(req)}`, { max: 30 })) {
      return json(
        { jsonrpc: '2.0', id: null, error: { code: -32002, message: 'Rate limit exceeded' } },
        429
      );
    }
    return unauthorized(req, 'Invalid, expired, or revoked token');
  }

  if (!checkRateLimit(`mcp-user:${user.id}`, { max: 120 })) {
    return json(
      { jsonrpc: '2.0', id: null, error: { code: -32002, message: 'Rate limit exceeded' } },
      429
    );
  }

  // ─── Body ──────────────────────────────────────────────────────────────
  const contentType = req.headers.get('Content-Type') ?? '';
  if (!contentType.includes('application/json')) {
    return json(
      {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Content-Type must be application/json' },
      },
      415
    );
  }

  const contentLengthHeader = req.headers.get('Content-Length');
  if (contentLengthHeader) {
    const declared = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declared) && declared > MCP_MAX_BODY) {
      return json(
        { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Request body too large' } },
        413
      );
    }
  }

  let rawBody: string;
  try {
    rawBody = await req.text();
  } catch {
    return json(
      { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Failed to read request body' } },
      400
    );
  }
  if (Buffer.byteLength(rawBody, 'utf8') > MCP_MAX_BODY) {
    return json(
      { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Request body too large' } },
      413
    );
  }

  // ─── Dispatch ──────────────────────────────────────────────────────────
  try {
    const { status, body } = await handleMcpPayload(rawBody, user);
    if (status === 202 || body === undefined) {
      return new Response(null, { status: 202 });
    }
    return json(body, status);
  } catch (error) {
    logError('mcp', error);
    return json(
      { jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal error' } },
      500
    );
  }
}
