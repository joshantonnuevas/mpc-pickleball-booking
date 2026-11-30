// Staff-only operations: blocks, settings, calendar and reports.
import { badRequest, conflict, notFound, translateDbError } from '../errors.js';
import { getCourt, getCourts, describeHours, rateFor, openHours } from './venue.js';
import { claimsForDate } from './availability.js';
import { listBookings } from './bookings.js';
import { claimHours } from './sessions.js';
import { formatHour, isValidDate } from '../time.js';
import { requireInt, requireText } from '../validate.js';

export const BLOCK_REASONS = ['Maintenance', 'Private event', 'Tournament', 'Weather', 'Other'];

export async function createBlock(db, body) {
  if (!isValidDate(body.date)) throw badRequest('Choose a valid date.', { field: 'date' });
  const courtId = requireInt(body.courtId, 'court', { min: 1 });
  const startHour = requireInt(body.startHour, 'start time', { min: 0, max: 23 });
  const endHour = requireInt(body.endHour, 'end time', { min: 1, max: 24 });
  if (endHour <= startHour) throw badRequest('End time must be after start time.', { field: 'endHour' });
  const reason = BLOCK_REASONS.includes(body.reason) ? body.reason : 'Other';
  try {
    return await db.tx(async (tx) => {
      const court = await getCourt(tx, courtId);
      if (!court) throw badRequest('Court not found.');
      const taken = await tx.all('SELECT hour FROM slot_claims WHERE court_id = $1 AND date = $2 AND hour >= $3 AND hour < $4 ORDER BY hour',
        [courtId, body.date, startHour, endHour]);
      if (taken.length) {
        throw conflict('SLOT_TAKEN', `${court.name} already has bookings or sessions at ${taken.map((t) => formatHour(t.hour)).join(', ')}. Cancel those first.`);
      }
      const { id } = await tx.one('INSERT INTO blocks (court_id, date, start_hour, end_hour, reason) VALUES ($1, $2, $3, $4, $5) RETURNING id',
        [courtId, body.date, startHour, endHour, reason]);
      await claimHours(tx, { courtId, date: body.date, startHour, endHour, sourceType: 'block', sourceId: id });
      return { id };
    });
  } catch (err) {
    throw translateDbError(err);
  }
}

export function deleteBlock(db, id) {
  return db.tx(async (tx) => {
    const b = await tx.one('SELECT id FROM blocks WHERE id = $1', [id]);
    if (!b) throw notFound('Block not found.');
    await tx.run("DELETE FROM slot_claims WHERE source_type = 'block' AND source_id = $1", [id]);
    await tx.run('DELETE FROM blocks WHERE id = $1', [id]);
    return { id };
  });
}

export async function updateVenue(db, body) {
  const v = [
    requireText(body.name, 'Venue name', { max: 80 }),
    requireText(body.initials, 'Initials', { max: 6 }).toUpperCase().replace(/[^A-Z0-9]/g, ''),
    requireText(body.location, 'Location', { max: 120, required: false }),
    requireText(body.contact, 'Contact', { max: 120, required: false }),
    requireText(body.instructions, 'Booking instructions', { max: 400, required: false }),
    !!body.show_open_play,
    !!body.show_coaching,
  ];
  if (!v[1]) throw badRequest('Initials must contain letters or numbers.', { field: 'initials' });
  await db.run(`UPDATE venue SET name=$1, initials=$2, location=$3, contact=$4, instructions=$5,
                show_open_play=$6, show_coaching=$7 WHERE id = 1`, v);
}

/**
 * Update a court's hours and/or rates. Rate changes only affect new quotes;
 * submitted bookings keep the rate stored on each booking_slots row.
 */
export async function updateCourt(db, id, body) {
  const court = await getCourt(db, id);
  if (!court) throw notFound('Court not found.');
  const next = { ...court };
  if (body.name !== undefined) next.name = requireText(body.name, 'Court name', { max: 40 });
  if (body.mode !== undefined) {
    if (!['open24', 'custom', 'closed'].includes(body.mode)) throw badRequest('Invalid hours mode.');
    next.mode = body.mode;
  }
  if (body.openHour !== undefined) next.open_hour = requireInt(body.openHour, 'opening time', { min: 0, max: 23 });
  if (body.closeHour !== undefined) next.close_hour = requireInt(body.closeHour, 'closing time', { min: 1, max: 24 });
  if (next.mode === 'custom' && next.open_hour === next.close_hour % 24) {
    throw badRequest('Opening and closing time are the same. Use "Open 24 hours" instead.');
  }
  if (body.weekdayRate !== undefined) next.weekday_rate = requireInt(body.weekdayRate, 'weekday rate', { min: 0, max: 100000 });
  if (body.weekendRate !== undefined) next.weekend_rate = requireInt(body.weekendRate, 'weekend rate', { min: 0, max: 100000 });
  await db.run(`UPDATE courts SET name=$1, mode=$2, open_hour=$3, close_hour=$4, weekday_rate=$5, weekend_rate=$6 WHERE id=$7`,
    [next.name, next.mode, next.open_hour, next.close_hour, next.weekday_rate, next.weekend_rate, id]);
  return next;
}

export async function updateEquipment(db, id, body) {
  const e = await db.one('SELECT * FROM equipment WHERE id = $1', [id]);
  if (!e) throw notFound('Item not found.');
  const price = body.price !== undefined ? requireInt(body.price, 'price', { min: 0, max: 100000 }) : e.price;
  const stock = body.stock !== undefined ? requireInt(body.stock, 'stock', { min: 0, max: 10000 }) : e.stock;
  const enabled = body.enabled !== undefined ? !!body.enabled : e.enabled;
  await db.run('UPDATE equipment SET price=$1, stock=$2, enabled=$3 WHERE id=$4', [price, stock, enabled, id]);
}

/** Staff calendar: every court hour with what holds it (names included; staff only). */
export async function staffCalendar(db, date) {
  const claims = await claimsForDate(db, date);
  const sessions = new Map((await db.all(`
    SELECT s.id, s.capacity, s.type,
      (SELECT count(*)::int FROM registrations r WHERE r.session_id = s.id AND r.status IN ('pending','confirmed','checked_in')) AS reserved
    FROM sessions s WHERE s.date = $1`, [date])).map((s) => [s.id, s]));
  const blocks = new Map((await db.all('SELECT * FROM blocks WHERE date = $1', [date])).map((b) => [b.id, b]));
  const courts = (await getCourts(db)).map((court) => {
    const open = openHours(court);
    return {
      id: court.id, name: court.name, rate: rateFor(court, date), hoursLabel: describeHours(court),
      cells: Array.from({ length: 24 }, (_, hour) => {
        const c = claims.get(`${court.id}:${hour}`);
        const base = { hour, open: open.has(hour) };
        if (!c) return { ...base, kind: 'free' };
        if (c.source_type === 'booking') {
          return { ...base, kind: 'booking', id: c.source_id, status: c.booking_status, reference: c.booking_ref, playerName: c.player_name };
        }
        if (c.source_type === 'session') {
          const s = sessions.get(c.source_id);
          return { ...base, kind: 'session', id: c.source_id, title: c.session_title, sessionType: c.session_type, reserved: s?.reserved ?? 0, capacity: s?.capacity ?? 0 };
        }
        const b = blocks.get(c.source_id);
        return { ...base, kind: 'block', id: c.source_id, reason: c.block_reason, startHour: b?.start_hour, endHour: b?.end_hour };
      }),
    };
  });
  return { date, courts };
}

/** Daily report. Counts each reference once; value uses the prices saved on each booking. */
export async function dailyReport(db, date) {
  const bookings = await listBookings(db, { date });
  const byStatus = { pending: 0, confirmed: 0, declined: 0, cancelled: 0 };
  for (const b of bookings) byStatus[b.status] += 1;
  const confirmed = bookings.filter((b) => b.status === 'confirmed');
  const hoursByCourt = (await getCourts(db)).map((c) => ({
    courtId: c.id, name: c.name,
    hours: confirmed.reduce((n, b) => n + b.slots.filter((s) => s.courtId === c.id).length, 0),
  }));
  const regRows = await db.all(`
    SELECT r.status, count(*)::int AS n FROM registrations r JOIN sessions s ON s.id = r.session_id
     WHERE s.date = $1 GROUP BY r.status`, [date]);
  const registrations = { pending: 0, confirmed: 0, checked_in: 0, waitlisted: 0, declined: 0, released: 0 };
  for (const r of regRows) registrations[r.status] = r.n;
  return {
    date,
    bookingsByStatus: byStatus,
    registrationsByStatus: registrations,
    confirmedQuotedValue: confirmed.reduce((sum, b) => sum + b.total, 0),
    confirmedCourtValue: confirmed.reduce((sum, b) => sum + b.court_total, 0),
    confirmedEquipmentValue: confirmed.reduce((sum, b) => sum + b.equipment_total, 0),
    confirmedCourtHours: hoursByCourt.reduce((n, c) => n + c.hours, 0),
    hoursByCourt,
    records: bookings.map((b) => ({
      id: b.id, reference: b.reference, playerName: b.player_name, mobile: b.mobile, status: b.status, source: b.source,
      total: b.total, hours: b.slots.length, courts: [...new Set(b.slots.map((s) => s.courtName))].join(', '),
    })),
  };
}

export function reportCsv(report) {
  // Quote every cell, and stop spreadsheet apps from running a cell that
  // starts with = + - @ as a formula (a player could type one as their name).
  const esc = (v) => {
    let t = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
    return `"${t.replace(/"/g, '""')}"`;
  };
  const head = ['Reference', 'Player', 'Mobile', 'Status', 'Source', 'Courts', 'Hours', 'Quoted total (PHP)'];
  const rows = report.records.map((r) => [r.reference, r.playerName, r.mobile, r.status, r.source, r.courts, r.hours, r.total]);
  return [head, ...rows].map((r) => r.map(esc).join(',')).join('\r\n');
}
