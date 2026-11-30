import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import fs from 'node:fs';
import { publicRoutes } from './routes/public.js';
import { staffRoutes } from './routes/staff.js';
import { COOKIE, login, logout, requireStaff, userForToken } from './auth.js';
import { AppError } from './errors.js';
import { rateLimit } from './rateLimit.js';
import { prepareDatabase } from './setup.js';
import { describeDbError } from './db/index.js';

// Browser security headers for API responses (vercel.json sets the same ones
// for the static pages Vercel serves directly).
function securityHeaders(_req, res, next) {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Content-Security-Policy': CSP,
  });
  if (process.env.VERCEL || process.env.NODE_ENV === 'production') {
    res.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
  }
  next();
}
export const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
  + "font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; "
  + "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'";
// Staff data must never be cached by the browser or a proxy.
function noStore(_req, res, next) { res.set('Cache-Control', 'no-store'); next(); }

export function createApp(db, { staticDir, autoSetup = true } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', process.env.VERCEL ? true : 'loopback'); // real client IP for rate limiting
  app.use(securityHeaders);
  app.use(express.json({ limit: '100kb' }));
  app.use((req, _res, next) => { if (req.body == null || typeof req.body !== 'object') req.body = {}; next(); });
  app.use(cookieParser());

  // CSRF guard: state-changing API calls must be JSON. Browsers can't send a
  // cross-site JSON POST without a CORS preflight, which we never approve.
  app.use('/api', (req, _res, next) => {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
    if (!req.is('application/json')) {
      return next(new AppError(415, 'JSON_REQUIRED', 'Requests must be sent as JSON.'));
    }
    // A browser always sends Origin on these requests; it must be this site.
    const origin = req.get('origin');
    if (origin) {
      let host = null;
      try { host = new URL(origin).host; } catch { /* malformed */ }
      if (host !== req.get('host')) return next(new AppError(403, 'BAD_ORIGIN', 'Request blocked.'));
    }
    next();
  });

  let ready = autoSetup ? null : Promise.resolve();

  // Plain-language check that the database is reachable and set up. Open
  // /api/health in a browser after deploying.
  app.get('/api/health', async (_req, res) => {
    try {
      await (ready ||= prepareDatabase(db).catch((err) => { ready = null; throw err; }));
      const { n } = await db.one('SELECT count(*)::int AS n FROM courts');
      res.json({ ok: true, database: 'connected', courts: n });
    } catch (err) {
      console.error('Health check failed:', err);
      res.status(503).json({ ok: false, ...describeDbError(err) });
    }
  });

  // On the first API request, make sure the schema, demo data and staff account exist.
  // (On Vercel each cold start does this once; it's quick when everything is already there.)
  app.use('/api', (_req, _res, next) => {
    ready ||= prepareDatabase(db).catch((err) => { ready = null; throw err; });
    ready.then(() => next(), (err) => { console.error('Database setup failed:', describeDbError(err).problem); next(err); });
  });

  const secureCookie = process.env.NODE_ENV === 'production' || !!process.env.VERCEL;
  // Two limits on sign-in: per device, and per staff email (so a password
  // can't be guessed by spreading attempts over many devices).
  const loginLimitIp = rateLimit(db, { name: 'login-ip', windowMs: 15 * 60 * 1000, max: 10 });
  const loginLimitEmail = rateLimit(db, { name: 'login-email', windowMs: 15 * 60 * 1000, max: 10,
    key: (req) => String(req.body?.email || '').trim().toLowerCase() });
  app.use('/api/auth', noStore);
  app.use('/api/staff', noStore);
  app.post('/api/auth/login', loginLimitIp, loginLimitEmail, async (req, res) => {
    const result = await login(db, req.body.email, req.body.password);
    if (!result) throw new AppError(401, 'BAD_CREDENTIALS', 'Email or password is incorrect.');
    res.cookie(COOKIE, result.token, { httpOnly: true, sameSite: 'lax', secure: secureCookie, maxAge: result.maxAge, path: '/' });
    res.json({ user: result.user });
  });
  app.post('/api/auth/logout', async (req, res) => {
    await logout(db, req.cookies?.[COOKIE]);
    res.clearCookie(COOKIE, { path: '/' });
    res.json({ ok: true });
  });
  app.get('/api/auth/me', async (req, res) => res.json({ user: await userForToken(db, req.cookies?.[COOKIE]) }));

  app.use('/api', publicRoutes(db));
  app.use('/api/staff', requireStaff(db), staffRoutes(db));
  app.use('/api', (_req, _res, next) => next(new AppError(404, 'NOT_FOUND', 'Unknown API route.')));

  if (staticDir && fs.existsSync(staticDir)) {
    app.use(express.static(staticDir));
    app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(staticDir, 'index.html')));
  }

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err instanceof AppError) {
      return res.status(err.status).json({ error: { code: err.code, message: err.message, ...(err.details || {}) } });
    }
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: { code: 'BAD_JSON', message: 'Malformed JSON.' } });
    }
    console.error(err);
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Something went wrong on our side. Please try again.' } });
  });
  return app;
}
