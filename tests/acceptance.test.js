// Automated versions of the activity's acceptance checks (section 05).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client, D1, D3 } from './helpers.js';

let srv; let player; let staff;
before(async () => {
  srv = await startServer();
  player = client(srv.base);
  staff = client(srv.base);
  assert.equal((await staff.login()).status, 200);
});
after(async () => srv.close());

const avail = async (date) => (await player.get(`/api/availability?date=${date}`)).data;
const slotStatus = (a, courtId, hour) => a.courts.find((c) => c.id === courtId).slots[hour].status;

test('multi-court request: quote, submit, confirm, look up, and quote stays fixed after a rate change', async () => {
  const date = D3();
  const a = await avail(date);
  const c1 = a.courts.find((c) => c.id === 1);
  const c2 = a.courts.find((c) => c.id === 2);
  const paddle = a.equipment.find((e) => e.name === 'Rental paddle');
  const body = {
    date,
    slots: [{ courtId: 1, hour: 10, rate: c1.rate }, { courtId: 2, hour: 11, rate: c2.rate }],
    items: [{ equipmentId: paddle.id, qty: 1, unitPrice: paddle.price }],
    name: 'Ana Cruz', mobile: '+63 917 555 0101',
  };
  const res = await player.post('/api/bookings', body);
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.match(res.data.reference, /^MPC-\d+$/);
  assert.equal(res.data.status, 'pending');
  assert.equal(res.data.quote.total, c1.rate + c2.rate + paddle.price);

  // Both hours are now shown as pending to everyone.
  const after1 = await avail(date);
  assert.equal(slotStatus(after1, 1, 10), 'pending');
  assert.equal(slotStatus(after1, 2, 11), 'pending');

  // Staff confirms the whole request.
  const ok = await staff.post(`/api/staff/bookings/${res.data.id}/confirm`);
  assert.equal(ok.status, 200);
  assert.equal(ok.data.status, 'confirmed');

  // Player looks it up with reference + mobile (any accepted format).
  const look = await player.post('/api/lookup', { reference: res.data.reference.toLowerCase(), mobile: '09175550101' });
  assert.equal(look.status, 200);
  assert.equal(look.data.status, 'confirmed');
  const quoted = look.data.total;

  // Staff raises rates; the submitted quote does not change.
  await staff.put('/api/staff/courts/1', { weekdayRate: 999, weekendRate: 999 });
  const look2 = await player.post('/api/lookup', { reference: res.data.reference, mobile: '09175550101' });
  assert.equal(look2.data.total, quoted);
  assert.equal(look2.data.slots.find((s) => s.courtId === 1).rate, c1.rate);
  await staff.put('/api/staff/courts/1', { weekdayRate: 400, weekendRate: 400 });
});

test('weekend example from the brief: Court 1 ₱400 + Court 2 ₱500 + paddle ₱80 = ₱980', async () => {
  // Find the next Saturday.
  let date = D3();
  while (new Date(`${date}T00:00:00Z`).getUTCDay() !== 6) {
    const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); date = d.toISOString().slice(0, 10);
  }
  const q = await player.post('/api/quote', { date, slots: [{ courtId: 1, hour: 7 }, { courtId: 2, hour: 7 }], items: [{ equipmentId: 1, qty: 1 }] });
  assert.equal(q.status, 200);
  assert.equal(q.data.total, 980);
});

test('price change at submission returns the updated quote and saves nothing', async () => {
  const date = D3();
  const body = { date, slots: [{ courtId: 3, hour: 15, rate: 1 }], items: [], name: 'Price Test', mobile: '09170000999' };
  const res = await player.post('/api/bookings', body);
  assert.equal(res.status, 409);
  assert.equal(res.data.error.code, 'PRICE_CHANGED');
  assert.ok(res.data.error.quote.total > 1);
  assert.equal(slotStatus(await avail(date), 3, 15), 'available');
});

test('conflicts: occupied slot rejected, multi-slot request with one conflict saves nothing', async () => {
  const date = D1(); // seeded: Court 2 08:00 is pending (MPC-1003)
  const a = await avail(date);
  const rate = a.courts.find((c) => c.id === 2).rate;
  const r1 = await player.post('/api/bookings', { date, slots: [{ courtId: 2, hour: 8, rate }], name: 'Late Comer', mobile: '09170001111' });
  assert.equal(r1.status, 409);
  assert.equal(r1.data.error.code, 'UNAVAILABLE');

  const r2 = await player.post('/api/bookings', {
    date, slots: [{ courtId: 2, hour: 12, rate }, { courtId: 2, hour: 8, rate }], name: 'Partial', mobile: '09170001112',
  });
  assert.equal(r2.status, 409);
  assert.equal(r2.data.error.quote.problems.length, 1);
  assert.equal(slotStatus(await avail(date), 2, 12), 'available', 'no partial booking saved');
});

test('two players racing for the same slot: exactly one wins', async () => {
  const date = D3();
  const rate = (await avail(date)).courts.find((c) => c.id === 4).rate;
  const browsers = Array.from({ length: 12 }, () => client(srv.base));
  const results = await Promise.all(browsers.map((b, i) => b.post('/api/bookings', {
    date, slots: [{ courtId: 4, hour: 20, rate }], name: `Racer ${i}`, mobile: `0917000${String(2000 + i)}`,
  })));
  assert.equal(results.filter((r) => r.status === 201).length, 1);
  assert.equal(results.filter((r) => r.status === 409).length, 11);
});

test('database itself rejects a second claim on the same court hour', async () => {
  const date = D3();
  const sql = "INSERT INTO slot_claims (court_id, date, hour, source_type, source_id) VALUES (1, $1, 3, 'block', 999)";
  await srv.db.run(sql, [date]);
  await assert.rejects(() => srv.db.run(sql, [date]), /duplicate key value violates unique constraint "slot_claims_pkey"/);
  await srv.db.run('DELETE FROM slot_claims WHERE source_id = 999');
});

test('database itself rejects promoting past capacity, even bypassing the app', async () => {
  const s = await srv.db.one("SELECT id FROM sessions WHERE title = 'Intermediate Ladder'"); // seeded 8/8
  await assert.rejects(() => srv.db.run(
    "INSERT INTO registrations (reference, session_id, player_name, mobile, status, fee) VALUES ('X-1', $1, 'Sneaky', '09990000000', 'confirmed', 0)", [s.id],
  ), /SESSION_FULL/);
});

test('declining and cancelling reopen the slots', async () => {
  const date = D3();
  const rate = (await avail(date)).courts.find((c) => c.id === 3).rate;
  const mk = (hour) => player.post('/api/bookings', { date, slots: [{ courtId: 3, hour, rate }], name: 'Reopen Test', mobile: '09170003333' });
  const a = await mk(17);
  const b = await mk(18);
  await staff.post(`/api/staff/bookings/${a.data.id}/decline`);
  await staff.post(`/api/staff/bookings/${b.data.id}/confirm`);
  await staff.post(`/api/staff/bookings/${b.data.id}/cancel`);
  const now = await avail(date);
  assert.equal(slotStatus(now, 3, 17), 'available');
  assert.equal(slotStatus(now, 3, 18), 'available');
});

test('back-to-back bookings are allowed (one ends exactly when the next begins)', async () => {
  const date = D3();
  const rate = (await avail(date)).courts.find((c) => c.id === 1).rate;
  const a = await player.post('/api/bookings', { date, slots: [{ courtId: 1, hour: 13, rate }], name: 'Back One', mobile: '09170004441' });
  const b = await player.post('/api/bookings', { date, slots: [{ courtId: 1, hour: 14, rate }], name: 'Back Two', mobile: '09170004442' });
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
});

test('equipment stock is enforced', async () => {
  const date = D3();
  const rate = (await avail(date)).courts.find((c) => c.id === 2).rate;
  const r = await player.post('/api/bookings', {
    date, slots: [{ courtId: 2, hour: 22, rate }], items: [{ equipmentId: 3, qty: 2 }], name: 'Greedy', mobile: '09170005555',
  });
  assert.equal(r.status, 409);
  assert.ok(r.data.error.quote.problems.some((p) => p.type === 'item'));
});

test('open play filters by date and skill level', async () => {
  const date = D1();
  const all = (await player.get(`/api/sessions?date=${date}&kind=open_play`)).data.sessions;
  assert.equal(all.length, 3);
  for (const level of ['Beginner', 'Intermediate', 'Advanced']) {
    const s = (await player.get(`/api/sessions?date=${date}&kind=open_play&level=${level}`)).data.sessions;
    assert.ok(s.length >= 1 && s.every((x) => x.skillLevel === level));
  }
  const other = (await player.get(`/api/sessions?date=${D3()}&kind=open_play`)).data.sessions;
  assert.equal(other.length, 0);
});

test('fill a session, waitlist the next player, free a spot and promote', async () => {
  const date = D1();
  const beginner = (await player.get(`/api/sessions?date=${date}&kind=open_play&level=Beginner`)).data.sessions[0];
  assert.equal(beginner.remaining, 2);
  const join = (mobile, intent = 'spot') => player.post(`/api/sessions/${beginner.id}/requests`, { name: 'Open Player', mobile, intent });
  assert.equal((await join('09181110001')).status, 201);
  assert.equal((await join('09181110002')).status, 201);
  const full = await join('09181110003');
  assert.equal(full.status, 409);
  assert.equal(full.data.error.code, 'SESSION_FULL');
  const wait = await join('09181110003', 'waitlist');
  assert.equal(wait.data.status, 'waitlisted');

  // Duplicate active registration for the same mobile is refused.
  const dup = await join('09181110001');
  assert.equal(dup.status, 409);

  const roster = (await staff.get(`/api/staff/sessions?date=${date}`)).data.sessions.find((s) => s.id === beginner.id).roster;
  const waitlisted = roster.find((r) => r.status === 'waitlisted');
  // Promotion is refused while full...
  assert.equal((await staff.post(`/api/staff/registrations/${waitlisted.id}/promote`)).status, 409);
  // ...until staff releases a spot.
  const confirmed = roster.find((r) => r.status === 'confirmed');
  assert.equal((await staff.post(`/api/staff/registrations/${confirmed.id}/release`)).status, 200);
  const promoted = await staff.post(`/api/staff/registrations/${waitlisted.id}/promote`);
  assert.equal(promoted.status, 200);
  assert.equal(promoted.data.status, 'confirmed');

  const look = await player.post('/api/lookup', { reference: wait.data.reference, mobile: '09181110003' });
  assert.equal(look.data.status, 'confirmed');
});

test('last session spot cannot be taken twice by simultaneous requests', async () => {
  const date = D3();
  const s = await staff.post('/api/staff/sessions', {
    type: 'clinic', title: 'Race Clinic', courtId: 2, date, startHour: 6, endHour: 7, skillLevel: 'Beginner', fee: 100, capacity: 1, coach: 'Coach Test',
  });
  assert.equal(s.status, 201, JSON.stringify(s.data));
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) => client(srv.base)
    .post(`/api/sessions/${s.data.id}/requests`, { name: 'Racer', mobile: `0919000000${i}` })));
  assert.equal(results.filter((r) => r.status === 201).length, 1);
});

test('book the last coaching place, and a private booking cannot overlap that session', async () => {
  const date = D1();
  const lesson = (await player.get(`/api/sessions?date=${date}&kind=coaching`)).data.sessions.find((s) => s.type === 'private_lesson');
  assert.equal(lesson.remaining, 1);
  const r = await player.post(`/api/sessions/${lesson.id}/requests`, { name: 'Lesson Taker', mobile: '09182220001' });
  assert.equal(r.status, 201);
  const again = (await player.get(`/api/sessions?date=${date}&kind=coaching`)).data.sessions.find((s) => s.id === lesson.id);
  assert.equal(again.remaining, 0);

  const a = await avail(date);
  const rate = a.courts.find((c) => c.id === 1).rate;
  assert.equal(slotStatus(a, 1, lesson.startHour), 'booked');
  const clash = await player.post('/api/bookings', { date, slots: [{ courtId: 1, hour: lesson.startHour, rate }], name: 'Clash', mobile: '09182220002' });
  assert.equal(clash.status, 409);
});

test('staff cannot create overlapping sessions, duplicate manual bookings, or block booked time', async () => {
  const date = D1();
  const overlap = await staff.post('/api/staff/sessions', {
    type: 'open_play', title: 'Overlap', courtId: 4, date, startHour: 19, endHour: 21, skillLevel: 'Beginner', fee: 100, capacity: 4,
  });
  assert.equal(overlap.status, 409);

  const d3 = D3();
  const manual = { date: d3, slots: [{ courtId: 3, hour: 9 }], name: 'Walk In', mobile: '09183330001', source: 'walk_in' };
  assert.equal((await staff.post('/api/staff/bookings', manual)).status, 201);
  assert.equal((await staff.post('/api/staff/bookings', manual)).status, 409);

  const block = await staff.post('/api/staff/blocks', { courtId: 3, date: d3, startHour: 8, endHour: 10, reason: 'Maintenance' });
  assert.equal(block.status, 409);
  const okBlock = await staff.post('/api/staff/blocks', { courtId: 3, date: d3, startHour: 10, endHour: 12, reason: 'Maintenance' });
  assert.equal(okBlock.status, 201);
  assert.equal(slotStatus(await avail(d3), 3, 10), 'closed');
});

test('court hours: closed courts and custom hours are respected', async () => {
  const date = D3();
  await staff.put('/api/staff/courts/4', { mode: 'custom', openHour: 8, closeHour: 20 });
  let a = await avail(date);
  assert.equal(slotStatus(a, 4, 7), 'closed');
  assert.equal(slotStatus(a, 4, 8), 'available');
  assert.equal(slotStatus(a, 4, 20), 'closed');
  await staff.put('/api/staff/courts/4', { mode: 'closed' });
  a = await avail(date);
  assert.ok(a.courts.find((c) => c.id === 4).slots.every((s) => s.status === 'closed'));
  await staff.put('/api/staff/courts/4', { mode: 'open24' });
});

test('invalid reference or mobile reveals nothing', async () => {
  const wrongMobile = await player.post('/api/lookup', { reference: 'MPC-1001', mobile: '09999999999' });
  assert.equal(wrongMobile.status, 404);
  assert.equal(JSON.stringify(wrongMobile.data).includes('Carlo'), false);
  const wrongRef = await player.post('/api/lookup', { reference: 'MPC-9999', mobile: '09171230001' });
  assert.equal(wrongRef.status, 404);
  assert.deepEqual(Object.keys(wrongMobile.data.error).sort(), Object.keys(wrongRef.data.error).sort());
});

test('players cannot use staff actions; staff routes require sign-in', async () => {
  const anon = client(srv.base);
  for (const [method, path] of [
    ['get', `/api/staff/calendar?date=${D1()}`],
    ['post', '/api/staff/bookings/1/confirm'],
    ['put', '/api/staff/courts/1'],
    ['post', '/api/staff/sessions'],
    ['get', `/api/staff/reports?date=${D1()}`],
  ]) {
    const r = await anon[method](path, {});
    assert.equal(r.status, 401, `${method} ${path}`);
  }
  const bad = await anon.post('/api/auth/login', { email: 'staff@test.local', password: 'wrong' });
  assert.equal(bad.status, 401);
});

test('reports count by status and label quoted value of confirmed bookings', async () => {
  const r = await staff.get(`/api/staff/reports?date=${D1()}`);
  assert.equal(r.status, 200);
  assert.equal(r.data.bookingsByStatus.confirmed, 1);
  assert.equal(r.data.bookingsByStatus.pending, 3);
  assert.equal(r.data.confirmedQuotedValue, 400); // seeded MPC-1001: one hour on Court 1 at ₱400
});
