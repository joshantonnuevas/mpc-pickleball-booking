// Staff sign-in. Passwords are bcrypt-hashed; the browser gets an opaque random
// token in an HttpOnly cookie and the server stores only its SHA-256 hash.
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { AppError } from './errors.js';

export const COOKIE = 'mpc_staff';
const TTL_MS = 12 * 60 * 60 * 1000; // one shift
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

export const hashPassword = (pw) => bcrypt.hashSync(pw, 10);

/**
 * Create the staff account from STAFF_EMAIL / STAFF_PASSWORD (set in .env
 * locally or in Vercel's Environment Variables) if it doesn't exist yet.
 * Credentials therefore live only in the environment, never in the repo.
 */
export async function ensureStaffUser(db) {
  const email = (process.env.STAFF_EMAIL || '').trim().toLowerCase();
  const password = process.env.STAFF_PASSWORD;
  if (!email || !password) return;
  if (password.length < 12) console.warn('STAFF_PASSWORD is short. Use at least 12 characters (a passphrase is best).');
  const existing = await db.one('SELECT id, password_hash FROM staff_users WHERE email = $1', [email]);
  if (!existing) {
    await db.run('INSERT INTO staff_users (email, name, password_hash) VALUES ($1, $2, $3) ON CONFLICT (email) DO NOTHING',
      [email, 'Front desk', hashPassword(password)]);
  } else if (!bcrypt.compareSync(password, existing.password_hash)) {
    // STAFF_PASSWORD was changed in the environment: apply it and sign out
    // every existing staff session.
    await db.run('UPDATE staff_users SET password_hash = $1 WHERE id = $2', [hashPassword(password), existing.id]);
    await db.run('DELETE FROM staff_sessions WHERE user_id = $1', [existing.id]);
  }
}

export async function login(db, email, password) {
  const user = await db.one('SELECT * FROM staff_users WHERE email = $1', [String(email || '').trim().toLowerCase()]);
  // Compare against a dummy hash when the user is unknown so timing doesn't reveal valid emails.
  const ok = bcrypt.compareSync(String(password || ''), user?.password_hash || DUMMY_HASH);
  if (!user || !ok) return null;
  const token = crypto.randomBytes(32).toString('base64url');
  await db.run('DELETE FROM staff_sessions WHERE expires_at < $1', [Date.now()]);
  await db.run('INSERT INTO staff_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [sha256(token), user.id, Date.now() + TTL_MS]);
  return { token, user: { id: user.id, email: user.email, name: user.name }, maxAge: TTL_MS };
}

export async function logout(db, token) {
  if (token) await db.run('DELETE FROM staff_sessions WHERE token_hash = $1', [sha256(token)]);
}

export async function userForToken(db, token) {
  if (!token) return null;
  return (await db.one(`
    SELECT u.id, u.email, u.name FROM staff_sessions s JOIN staff_users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > $2`, [sha256(token), Date.now()])) || null;
}

/** Express middleware: every /api/staff route goes through this on the server. */
export function requireStaff(db) {
  return async (req, _res, next) => {
    const user = await userForToken(db, req.cookies?.[COOKIE]);
    if (!user) return next(new AppError(401, 'UNAUTHENTICATED', 'Staff sign-in required.'));
    req.staff = user;
    next();
  };
}
