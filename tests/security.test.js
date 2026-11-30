// Security checks: shared rate limits, cross-site requests, headers, CSV
// formula injection, and rotating the staff password from the environment.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client, STAFF, D1 } from './helpers.js';
import { createApp } from '../server/app.js';
import { ensureStaffUser } from '../server/auth.js';
import { reportCsv } from '../server/services/staffOps.js';

let srv;
before(async () => { srv = await startServer(); });
after(async () => srv.close());

test('login limit is shared by every server instance (as on Vercel)', async () => {
  delete process.env.DISABLE_RATE_LIMIT;
  try {
    // A second app on the same database stands in for another serverless instance.
    const second = createApp(srv.db, { autoSetup: false });
    const s2 = await new Promise((r) => { const s = second.listen(0, () => r(s)); });
    const bases = [srv.base, `http://127.0.0.1:${s2.address().port}`];
    const statuses = [];
    for (let i = 0; i < 12; i++) {
      const res = await client(bases[i % 2]).post('/api/auth/login', { email: STAFF.email, password: `guess-${i}` });
      statuses.push(res.status);
    }
    await new Promise((r) => s2.close(r));
    assert.deepEqual(statuses.slice(0, 10), Array(10).fill(401));
    assert.deepEqual(statuses.slice(10), [429, 429]);
    // Even the right password is refused while locked out.
    assert.equal((await client(srv.base).login()).status, 429);
  } finally {
    process.env.DISABLE_RATE_LIMIT = '1';
    await srv.db.run('DELETE FROM rate_hits');
  }
});

test('cross-site requests and non-JSON writes are refused', async () => {
  const evil = await fetch(`${srv.base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: JSON.stringify(STAFF),
  });
  assert.equal(evil.status, 403);
  const form = await fetch(`${srv.base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'email=a&password=b',
  });
  assert.equal(form.status, 415);
  const empty = await fetch(`${srv.base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
  assert.equal(empty.status, 401);
});

test('security headers are sent and staff data is not cached', async () => {
  const staff = client(srv.base);
  await staff.login();
  const res = await fetch(`${srv.base}/api/venue`);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  const me = await fetch(`${srv.base}/api/auth/me`);
  assert.equal(me.headers.get('cache-control'), 'no-store');
});

test('CSV export cannot smuggle spreadsheet formulas', () => {
  const csv = reportCsv({ records: [{ reference: 'MPC-1', playerName: '=HYPERLINK("http://x","y")', mobile: '0917', status: 'confirmed', source: 'online', courts: 'Court 1', hours: 1, total: 400 }] });
  assert.match(csv, /"'=HYPERLINK\(""http:\/\/x"",""y""\)"/);
});

test('changing STAFF_PASSWORD in the environment replaces the old one and signs everyone out', async () => {
  const staff = client(srv.base);
  assert.equal((await staff.login()).status, 200);
  process.env.STAFF_PASSWORD = 'a-brand-new-passphrase';
  try {
    await ensureStaffUser(srv.db);
    assert.equal((await staff.get(`/api/staff/calendar?date=${D1()}`)).status, 401);
    assert.equal((await client(srv.base).login()).status, 401);
    assert.equal((await client(srv.base).post('/api/auth/login', { email: STAFF.email, password: 'a-brand-new-passphrase' })).status, 200);
  } finally {
    process.env.STAFF_PASSWORD = STAFF.password;
    await ensureStaffUser(srv.db);
  }
});
