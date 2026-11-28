// Staff sign-in. Passwords are bcrypt-hashed; the browser gets an opaque random
// token in an HttpOnly cookie and the server stores only its SHA-256 hash.
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { AppError } from './errors.js';

export const COOKIE = 'mpc_staff';
const TTL_MS = 12 * 60 * 60 * 1000; // one shift

const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function login(db, email, password) {
  const user = db.prepare('SELECT * FROM staff_users WHERE email = ?').get(String(email || '').trim().toLowerCase());
  // Compare against a dummy hash when the user is unknown so timing doesn't reveal valid emails.
  const ok = bcrypt.compareSync(String(password || ''), user?.password_hash || DUMMY_HASH);
  if (!user || !ok) return null;
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('DELETE FROM staff_sessions WHERE expires_at < ?').run(Date.now());
  db.prepare('INSERT INTO staff_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(sha256(token), user.id, Date.now() + TTL_MS);
  return { token, user: { id: user.id, email: user.email, name: user.name }, maxAge: TTL_MS };
}

export function logout(db, token) {
  if (token) db.prepare('DELETE FROM staff_sessions WHERE token_hash = ?').run(sha256(token));
}

export function userForToken(db, token) {
  if (!token) return null;
  return db.prepare(`
    SELECT u.id, u.email, u.name FROM staff_sessions s JOIN staff_users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`).get(sha256(token), Date.now()) || null;
}

/** Express middleware: every /api/staff route goes through this on the server. */
export function requireStaff(db) {
  return (req, _res, next) => {
    const user = userForToken(db, req.cookies?.[COOKIE]);
    if (!user) return next(new AppError(401, 'UNAUTHENTICATED', 'Staff sign-in required.'));
    req.staff = user;
    next();
  };
}

export function hashPassword(pw) {
  return bcrypt.hashSync(pw, 10);
}
