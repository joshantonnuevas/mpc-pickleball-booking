// "Separate browsers" taken further: two separate server PROCESSES (like two
// Vercel function instances) share one Postgres database and race for the same
// court hour and the same last session spot. Only the database can referee this.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { TEST_DB } from './helpers.js';
import { openDb, migrate } from '../server/db/index.js';
import { seed, resetDatabase } from '../server/db/seed.js';
import { addDays, manilaNow } from '../server/time.js';

function startProcess(port) {
  const child = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, DATABASE_URL: TEST_DB, PORT: String(port), STAFF_PASSWORD: 'x-test-only', DISABLE_RATE_LIMIT: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return new Promise((resolve, reject) => {
    child.stdout.on('data', (d) => { if (String(d).includes('http://localhost')) resolve(child); });
    child.on('exit', (code) => reject(new Error(`server exited ${code}`)));
  });
}

test('two server processes cannot both claim the same court hour or the last spot', async () => {
  const db = openDb(TEST_DB);
  await resetDatabase(db);
  await migrate(db);
  await seed(db, { log: () => {} });
  const a = await startProcess(3901);
  const b = await startProcess(3902);
  try {
    const date = addDays(manilaNow().date, 4);
    const rate = (await (await fetch(`http://127.0.0.1:3901/api/availability?date=${date}`)).json()).courts[0].rate;
    const send = (port, i) => fetch(`http://127.0.0.1:${port}/api/bookings`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date, slots: [{ courtId: 1, hour: 19, rate }], name: `Proc ${i}`, mobile: `0917333${String(1000 + i)}` }),
    }).then((r) => r.status);
    const statuses = await Promise.all(Array.from({ length: 20 }, (_, i) => send(i % 2 ? 3901 : 3902, i)));
    assert.equal(statuses.filter((s) => s === 201).length, 1, `statuses: ${statuses}`);
    assert.equal(statuses.filter((s) => s === 409).length, 19);

    // Last spot: make a 1-place clinic, then 20 requests across both processes.
    const { id } = await db.one(`INSERT INTO sessions (type, title, court_id, date, start_hour, end_hour, skill_level, fee, capacity, coach)
                                 VALUES ('clinic', 'Race', 3, $1, 7, 8, 'Beginner', 100, 1, 'Coach') RETURNING id`, [date]);
    const join = (port, i) => fetch(`http://127.0.0.1:${port}/api/sessions/${id}/requests`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: `Proc ${i}`, mobile: `0918444${String(1000 + i)}` }),
    }).then((r) => r.status);
    const joins = await Promise.all(Array.from({ length: 20 }, (_, i) => join(i % 2 ? 3901 : 3902, i)));
    assert.equal(joins.filter((s) => s === 201).length, 1, `statuses: ${joins}`);
  } finally {
    a.kill(); b.kill();
    await db.close();
  }
});
