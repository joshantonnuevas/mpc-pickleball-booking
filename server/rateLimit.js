import { AppError } from './errors.js';

/** Tiny in-memory fixed-window limiter (enough for a single-venue deployment). */
export function rateLimit({ windowMs, max }) {
  const hits = new Map();
  return (req, _res, next) => {
    if (process.env.DISABLE_RATE_LIMIT === '1') return next();
    const now = Date.now();
    const key = req.ip;
    const entry = hits.get(key);
    if (!entry || entry.reset < now) hits.set(key, { count: 1, reset: now + windowMs });
    else if (++entry.count > max) return next(new AppError(429, 'RATE_LIMITED', 'Too many attempts. Please wait a few minutes and try again.'));
    next();
  };
}
