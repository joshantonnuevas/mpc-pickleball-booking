// Demo data for Mactan Pickleball Club. Dates are relative to "today" in Cebu so
// the demo always has upcoming sessions, whenever it is run.
import { submitPlayerRequest, changeBookingStatus } from '../services/bookings.js';
import { createSession } from '../services/sessions.js';
import { createBlock } from '../services/staffOps.js';
import { addDays, manilaNow } from '../time.js';

/** Seed only when the database has no venue yet. Safe if two cold starts race. */
export async function seedIfEmpty(db, opts) {
  if (await db.one('SELECT 1 FROM venue WHERE id = 1')) return false;
  return seed(db, opts);
}

export async function seed(db, { log = console.log, baseDate = manilaNow().date } = {}) {
  const D1 = addDays(baseDate, 1);
  const D2 = addDays(baseDate, 2);
  const longAgo = { date: '2000-01-01', hour: 0 }; // lets seeding ignore "past slot" checks

  // Inserting the venue row doubles as a lock: whoever inserts it does the seeding.
  const claimed = await db.one(`INSERT INTO venue (id, name, initials, location, contact, instructions)
    VALUES (1, 'Mactan Pickleball Club', 'MPC', 'Lapu-Lapu City, Cebu', 'm.me/mactanpickleballclub',
            'Submit your request and the venue will confirm your schedule.')
    ON CONFLICT (id) DO NOTHING RETURNING id`);
  if (!claimed) return false;

  for (const [id, name, weekday, weekend] of [[1, 'Court 1', 400, 400], [2, 'Court 2', 400, 500], [3, 'Court 3', 450, 550], [4, 'Court 4', 400, 450]]) {
    await db.run("INSERT INTO courts (id, name, sort_order, mode, weekday_rate, weekend_rate) VALUES ($1, $2, $1, 'open24', $3, $4)", [id, name, weekday, weekend]);
  }
  for (const [id, name, unit, price, stock] of [[1, 'Rental paddle', 'paddle', 80, 6], [2, 'Ball pack', 'pack', 150, 12], [3, 'Ball machine', 'booking', 300, 1]]) {
    await db.run('INSERT INTO equipment (id, name, unit, price, stock, sort_order) VALUES ($1, $2, $3, $4, $5, $1)', [id, name, unit, price, stock]);
  }

  // Sessions (published sessions occupy their court hours).
  const sessions = [
    { type: 'open_play', title: 'Beginner Open Play', description: 'New to pickleball or still learning scoring and basic shots.', courtId: 4, date: D1, startHour: 18, endHour: 20, skillLevel: 'Beginner', fee: 200, capacity: 8, coach: '', fill: 6 },
    { type: 'open_play', title: 'Intermediate Rally Night', description: 'Comfortable with the rules and able to sustain a rally.', courtId: 2, date: D1, startHour: 18, endHour: 20, skillLevel: 'Intermediate', fee: 250, capacity: 8, coach: '', fill: 3 },
    { type: 'open_play', title: 'Advanced Challenge Court', description: 'Experienced players looking for faster, more competitive games.', courtId: 1, date: D1, startHour: 20, endHour: 22, skillLevel: 'Advanced', fee: 300, capacity: 4, coach: '', fill: 4 },
    { type: 'clinic', title: 'Beginner Clinic', description: 'Grip, serve, dink and scoring basics in a small group.', courtId: 3, date: D1, startHour: 14, endHour: 16, skillLevel: 'Beginner', fee: 350, capacity: 6, coach: 'Coach Ana', fill: 0 },
    { type: 'private_lesson', title: 'Private lesson with Coach Marco', description: 'One-on-one session tailored to your game.', courtId: 1, date: D1, startHour: 16, endHour: 17, skillLevel: 'All levels', fee: 900, capacity: 1, coach: 'Coach Marco', fill: 0 },
    { type: 'open_play', title: 'Sunrise Open Play', description: 'Early games for all levels before work.', courtId: 3, date: D2, startHour: 6, endHour: 8, skillLevel: 'Beginner', fee: 180, capacity: 8, coach: '', fill: 2 },
    { type: 'open_play', title: 'Intermediate Ladder', description: 'Rotating doubles, winners move up.', courtId: 2, date: D2, startHour: 19, endHour: 21, skillLevel: 'Intermediate', fee: 250, capacity: 8, coach: '', fill: 8 },
  ];
  for (const s of sessions) {
    const { id } = await createSession(db, s, longAgo);
    for (let i = 1; i <= s.fill; i++) {
      await db.run(`INSERT INTO registrations (reference, session_id, player_name, mobile, status, fee)
                    VALUES ('MPC-OP-' || nextval('session_op_ref_seq'), $1, $2, $3, 'confirmed', $4)`,
      [id, `${s.skillLevel} Player ${i}`, `0917${String(id).padStart(2, '0')}${String(i).padStart(5, '0')}`, s.fee]);
    }
  }

  // Private court requests (go through the same rules as the player app).
  const req = (name, mobile, slots, items = []) => submitPlayerRequest(db, { selection: { date: D1, slots, items }, name, mobile, now: longAgo });
  const b1 = await req('Carlo Reyes', '09171230001', [{ courtId: 1, hour: 8 }]);
  await changeBookingStatus(db, b1.id, 'confirm');
  await req('Mia Santos', '09171230002', [{ courtId: 2, hour: 9 }]);
  await req('Josh Tan', '09171256170', [{ courtId: 2, hour: 8 }]);
  await req('Josh Tan', '09171256170', [{ courtId: 2, hour: 6 }], [{ equipmentId: 1, qty: 1 }]);

  await createBlock(db, { courtId: 4, date: D2, startHour: 12, endHour: 14, reason: 'Maintenance' });
  log(`Seeded Mactan Pickleball Club demo data (sessions and requests on ${D1} and ${D2}).`);
  return true;
}

/** Drop every app table so `npm run seed` can start fresh. */
export async function resetDatabase(db) {
  await db.run(`DROP TABLE IF EXISTS rate_hits, staff_sessions, staff_users, slot_claims, blocks, registrations, sessions,
                booking_items, booking_slots, bookings, equipment, courts, venue CASCADE;
                DROP SEQUENCE IF EXISTS booking_ref_seq, session_op_ref_seq, session_co_ref_seq;`);
}
