// "Separate browsers" taken further: two separate server PROCESSES share one
// database file and race for the same court hour. Only the database can
// referee this, via BEGIN IMMEDIATE + the slot_claims primary key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addDays, manilaNow } from '../server/time.js';

function startProcess(dbFile, port) {
  const child = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, DATABASE_FILE: dbFile, PORT: String(port), STAFF_PASSWORD: 'x-test-only', DISABLE_RATE_LIMIT: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return new Promise((resolve, reject) => {
    child.stdout.on('data', (d) => { if (String(d).includes('http://localhost')) resolve(child); });
    child.on('exit', (code) => reject(new Error(`server exited ${code}`)));
  });
}

test('two server processes cannot both claim the same court hour', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mpc-'));
  const dbFile = path.join(dir, 'race.db');
  const a = await startProcess(dbFile, 3901);
  const b = await startProcess(dbFile, 3902); // database already seeded by the first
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
  } finally {
    a.kill(); b.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
