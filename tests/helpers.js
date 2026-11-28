import 'dotenv/config';
import { openDb, migrate } from '../server/db/index.js';
import { createApp } from '../server/app.js';
import { seed, resetDatabase } from '../server/db/seed.js';
import { ensureStaffUser } from '../server/auth.js';
import { addDays, manilaNow } from '../server/time.js';

export const STAFF = { email: 'staff@test.local', password: 'test-password-123' };

/**
 * Tests need a real, disposable Postgres database, e.g.
 *   TEST_DATABASE_URL=postgres://postgres@localhost:5432/mpc_test npm test
 * Every test file wipes it and loads fresh demo data. Never point this at Supabase production.
 */
export const TEST_DB = process.env.TEST_DATABASE_URL;
if (!TEST_DB) throw new Error('Set TEST_DATABASE_URL to an empty, disposable Postgres database to run the tests.');

/** Fresh seeded database + HTTP server on a random port. */
export async function startServer() {
  process.env.STAFF_EMAIL = STAFF.email;
  process.env.STAFF_PASSWORD = STAFF.password;
  process.env.DISABLE_RATE_LIMIT = '1';
  const db = openDb(TEST_DB);
  await resetDatabase(db);
  await migrate(db);
  await seed(db, { log: () => {} });
  await ensureStaffUser(db);
  const app = createApp(db, { autoSetup: false });
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  return { db, base, close: async () => { await new Promise((r) => server.close(r)); await db.close(); } };
}

export const D1 = () => addDays(manilaNow().date, 1); // seeded demo day (tomorrow)
export const D3 = () => addDays(manilaNow().date, 3); // empty day for clean tests

/** Minimal client that keeps a cookie jar, like a separate browser. */
export function client(base) {
  let cookie = '';
  async function call(method, path, body) {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data };
  }
  return {
    get: (p) => call('GET', p),
    post: (p, b = {}) => call('POST', p, b),
    put: (p, b = {}) => call('PUT', p, b),
    del: (p) => call('DELETE', p, {}),
    login: () => call('POST', '/api/auth/login', STAFF),
  };
}
