import { AppError } from './errors.js';

/**
 * Rate limiter backed by the database, so the limit holds across every
 * serverless instance on Vercel (an in-memory counter would reset per instance).
 * Fixed window: one row per (limit name, client key), counted atomically.
 *
 *   rateLimit(db, { name: 'login', windowMs, max, key: (req) => req.ip })
 */
export function rateLimit(db, { name, windowMs, max, key = (req) => req.ip, message }) {
  return async (req, _res, next) => {
    if (process.env.DISABLE_RATE_LIMIT === '1') return next();
    const k = key(req);
    if (!k) return next();
    const now = Date.now();
    const row = await db.one(`
      INSERT INTO rate_hits (bucket, reset_at, count) VALUES ($1, $2, 1)
      ON CONFLICT (bucket) DO UPDATE SET
        count    = CASE WHEN rate_hits.reset_at <= $3 THEN 1 ELSE rate_hits.count + 1 END,
        reset_at = CASE WHEN rate_hits.reset_at <= $3 THEN $2 ELSE rate_hits.reset_at END
      RETURNING count`, [`${name}:${String(k).slice(0, 200)}`, now + windowMs, now]);
    // Occasionally clear out old rows.
    if (Math.random() < 0.01) db.run('DELETE FROM rate_hits WHERE reset_at < $1', [now]).catch(() => {});
    if (row.count > max) {
      return next(new AppError(429, 'RATE_LIMITED', message || 'Too many attempts. Please wait a few minutes and try again.'));
    }
    next();
  };
}
