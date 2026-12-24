import { Layout } from '../components/layout';
import { LandingPage } from '../components/pages/landing';
import { LoginPage } from '../components/pages/login';
import { RegisterPage } from '../components/pages/register';
import { db } from '../config/database';
import { getSessionFromRequest } from '../middleware/auth';
import { disconnectSessionConnections } from '../realtime/handlers';
import { loginSchema, registerSchema } from '../schemas';
import { teamService } from '../services/team.service';
import { userService } from '../services/user.service';
import { parseCookie } from '../utils/cookie';
import { safeRedirectPath } from '../utils/html';
import {
  clearSessionCookie,
  clientIp,
  inlineErrorResponse,
  parseFormData,
  setSessionCookie,
} from '../utils/http';
import { logError } from '../utils/logger';
import { checkRateLimit } from '../utils/rate-limit';
import { validateBody } from '../utils/validation';

export async function handleAuthRoutes(
  req: Request,
  url: URL,
  method: string
): Promise<Response | null> {
  // Home page
  if (url.pathname === '/' && method === 'GET') {
    const user = getSessionFromRequest(req);
    if (user) {
      return new Response('', {
        status: 302,
        headers: { Location: '/dashboard' },
      });
    }
    const html = await (
      <Layout title="Welcome">
        <LandingPage />
      </Layout>
    );
    return new Response(html, {
      headers: { 'Content-Type': 'text/html' },
    });
  }

  // Register page
  if (url.pathname === '/register' && method === 'GET') {
    const user = getSessionFromRequest(req);
    const redirectTo = safeRedirectPath(url.searchParams.get('redirect'));
    if (user) {
      return new Response('', {
        status: 302,
        headers: { Location: redirectTo },
      });
    }
    const mode = (process.env.REGISTRATION_MODE || 'open').toLowerCase();
    const html = await (
      <Layout title="Register" scripts={['/js/forms.js']}>
        <RegisterPage redirectTo={redirectTo} registrationMode={mode} />
      </Layout>
    );
    return new Response(html, {
      headers: { 'Content-Type': 'text/html' },
    });
  }

  // Register submission
  if (url.pathname === '/register' && method === 'POST') {
    if (!checkRateLimit(`register:${clientIp(req)}`)) {
      return new Response('Too many attempts. Please try again later.', { status: 429 });
    }
    try {
      const data = await parseFormData(req);
      const redirectTo = safeRedirectPath(data.redirect);

      // Optional REGISTRATION_MODE: open (default) | invite_only | closed
      const mode = (process.env.REGISTRATION_MODE || 'open').toLowerCase();
      if (mode === 'closed') {
        return inlineErrorResponse(
          'Registration is currently closed. Ask your team admin to enable signups.',
          { status: 403, headers: { 'HX-Reswap': 'innerHTML', 'X-Swap-Error': 'true' } }
        );
      }
      if (mode === 'invite_only') {
        const userCount = (db.query('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
        if (userCount > 0) {
          let validInvite = false;
          try {
            const target = new URL(redirectTo, 'http://localhost');
            const m = /^\/teams\/([^/]+)\/join$/.exec(target.pathname);
            const token = target.searchParams.get('token');
            if (m?.[1] && token) {
              const team = teamService.getBySlug(m[1]);
              validInvite = teamService.validateInviteToken(team.id, token);
            }
          } catch {
            validInvite = false;
          }
          if (!validInvite) {
            return inlineErrorResponse(
              'Registration is invite-only. Open a team invite link to create an account.',
              { status: 403, headers: { 'HX-Reswap': 'innerHTML', 'X-Swap-Error': 'true' } }
            );
          }
        }
      }

      const input = validateBody(data, registerSchema);
      if (input instanceof Response) return input;

      const result = await userService.register({
        email: input.email,
        password: input.password,
        displayName: input.displayName,
      });
      const isHtmx = req.headers.get('HX-Request') === 'true';

      if (isHtmx) {
        return new Response('', {
          status: 200,
          headers: {
            'HX-Redirect': redirectTo,
            'Set-Cookie': setSessionCookie(result.sessionId),
          },
        });
      }

      return new Response('', {
        status: 302,
        headers: {
          Location: redirectTo,
          'Set-Cookie': setSessionCookie(result.sessionId),
        },
      });
    } catch (error) {
      logError('auth', error);
      const errorMessage = error instanceof Error ? error.message : 'Registration failed';
      return inlineErrorResponse(errorMessage, { headers: { 'HX-Reswap': 'innerHTML' } });
    }
  }

  // Login page
  if (url.pathname === '/login' && method === 'GET') {
    const user = getSessionFromRequest(req);
    const redirectTo = safeRedirectPath(url.searchParams.get('redirect'));
    if (user) {
      return new Response('', {
        status: 302,
        headers: { Location: redirectTo },
      });
    }
    const html = await (
      <Layout title="Login">
        <LoginPage redirectTo={redirectTo} />
      </Layout>
    );
    return new Response(html, {
      headers: { 'Content-Type': 'text/html' },
    });
  }

  // Login submission
  if (url.pathname === '/login' && method === 'POST') {
    if (!checkRateLimit(`login:${clientIp(req)}`)) {
      return new Response('Too many attempts. Please try again later.', { status: 429 });
    }
    try {
      const data = await parseFormData(req);
      const input = validateBody(data, loginSchema);
      if (input instanceof Response) return input;
      if (!checkRateLimit(`login-email:${input.email.trim().toLowerCase()}`, { max: 20 })) {
        return new Response('Too many attempts for this account. Please try again later.', {
          status: 429,
        });
      }

      const result = await userService.login(input.email, input.password);
      const isHtmx = req.headers.get('HX-Request') === 'true';
      const redirectTo = safeRedirectPath(data.redirect);

      if (isHtmx) {
        return new Response('', {
          status: 200,
          headers: {
            'HX-Redirect': redirectTo,
            'Set-Cookie': setSessionCookie(result.sessionId),
          },
        });
      }

      return new Response('', {
        status: 302,
        headers: {
          Location: redirectTo,
          'Set-Cookie': setSessionCookie(result.sessionId),
        },
      });
    } catch (error) {
      logError('auth', error);
      const errorMessage = error instanceof Error ? error.message : 'Login failed';
      return inlineErrorResponse(errorMessage, { headers: { 'HX-Reswap': 'innerHTML' } });
    }
  }

  // Logout
  if (url.pathname === '/logout' && method === 'POST') {
    const cookieHeader = req.headers.get('Cookie');
    const sessionId = parseCookie(cookieHeader, 'session_id');

    if (sessionId) {
      userService.deleteSession(sessionId);
      disconnectSessionConnections(sessionId);
    }

    return new Response('', {
      status: 302,
      headers: {
        Location: '/',
        'Set-Cookie': clearSessionCookie(),
      },
    });
  }

  return null;
}
