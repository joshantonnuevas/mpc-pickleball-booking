// Staff-only operations: blocks, settings, calendar and reports.
import { writeTx } from '../db/index.js';
import { badRequest, conflict, notFound, translateDbError } from '../errors.js';
import { getCourt, getCourts, describeHours, rateFor, openHours } from './venue.js';
import { claimsForDate } from './availability.js';
import { listBookings } from './bookings.js';
import { formatHour, isValidDate } from '../time.js';
import { requireInt, requireText } from '../validate.js';

export const BLOCK_REASONS = ['Maintenance', 'Private event', 'Tournament', 'Weather', 'Other'];

export function createBlock(db, body) {
  if (!isValidDate(body.date)) throw badRequest('Choose a valid date.', { field: 'date' });
  const courtId = requireInt(body.courtId, 'court', { min: 1 });
  const startHour = requireInt(body.startHour, 'start time', { min: 0, max: 23 });
  const endHour = requireInt(body.endHour, 'end time', { min: 1, max: 24 });
  if (endHour <= startHour) throw badRequest('End time must be after start time.', { field: 'endHour' });
  const reason = BLOCK_REASONS.includes(body.reason) ? body.reason : 'Other';
  try {
    return writeTx(db, () => {
      const court = getCourt(db, courtId);
      if (!court) throw badRequest('Court not found.');
      const taken = db.prepare('SELECT hour FROM slot_claims WHERE court_id = ? AND date = ? AND hour >= ? AND hour < ? ORDER BY hour')
        .all(courtId, body.date, startHour, endHour);
      if (taken.length) {
        throw conflict('SLOT_TAKEN', `${court.name} already has bookings or sessions at ${taken.map((t) => formatHour(t.hour)).join(', ')}. Cancel those first.`);
      }
      const { id } = db.prepare('INSERT INTO blocks (court_id, date, start_hour, end_hour, reason) VALUES (?, ?, ?, ?, ?) RETURNING id')
        .get(courtId, body.date, startHour, endHour, reason);
      const stmt = db.prepare("INSERT INTO slot_claims (court_id, date, hour, source_type, source_id) VALUES (?, ?, ?, 'block', ?)");
      for (let h = startHour; h < endHour; h++) stmt.run(courtId, body.date, h, id);
      return { id };
    });
  } catch (err) {
    throw translateDbError(err);
  }
}

export function deleteBlock(db, id) {
  return writeTx(db, () => {
    const b = db.prepare('SELECT id FROM blocks WHERE id = ?').get(id);
    if (!b) throw notFound('Block not found.');
    db.prepare("DELETE FROM slot_claims WHERE source_type = 'block' AND source_id = ?").run(id);
    db.prepare('DELETE FROM blocks WHERE id = ?').run(id);
    return { id };
  });
}

export function updateVenue(db, body) {
  const v = {
    name: requireText(body.name, 'Venue name', { max: 80 }),
    initials: requireText(body.initials, 'Initials', { max: 6 }).toUpperCase().replace(/[^A-Z0-9]/g, ''),
    location: requireText(body.location, 'Location', { max: 120, required: false }),
    contact: requireText(body.contact, 'Contact', { max: 120, required: false }),
    instructions: requireText(body.instructions, 'Booking instructions', { max: 400, required: false }),
    show_open_play: body.show_open_play ? 1 : 0,
    show_coaching: body.show_coaching ? 1 : 0,
  };
  if (!v.initials) throw badRequest('Initials must contain letters or numbers.', { field: 'initials' });
  db.prepare(`UPDATE venue SET name=@name, initials=@initials, location=@location, contact=@contact,
              instructions=@instructions, show_open_play=@show_open_play, show_coaching=@show_coaching WHERE id = 1`).run(v);
}

/**
 * Update a court's hours and/or rates. Rate changes only affect new quotes;
 * submitted bookings keep the rate stored on each booking_slots row.
 */
export function updateCourt(db, id, body) {
  const court = getCourt(db, id);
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
  db.prepare(`UPDATE courts SET name=@name, mode=@mode, open_hour=@open_hour, close_hour=@close_hour,
              weekday_rate=@weekday_rate, weekend_rate=@weekend_rate WHERE id=@id`).run({
    id: next.id, name: next.name, mode: next.mode, open_hour: next.open_hour, close_hour: next.close_hour,
    weekday_rate: next.weekday_rate, weekend_rate: next.weekend_rate,
  });
  return next;
}

export function updateEquipment(db, id, body) {
  const e = db.prepare('SELECT * FROM equipment WHERE id = ?').get(id);
  if (!e) throw notFound('Item not found.');
  const next = {
    id,
    price: body.price !== undefined ? requireInt(body.price, 'price', { min: 0, max: 100000 }) : e.price,
    stock: body.stock !== undefined ? requireInt(body.stock, 'stock', { min: 0, max: 10000 }) : e.stock,
    enabled: body.enabled !== undefined ? (body.enabled ? 1 : 0) : e.enabled,
  };
  db.prepare('UPDATE equipment SET price=@price, stock=@stock, enabled=@enabled WHERE id=@id').run(next);
}

/** Staff calendar: every court hour with what holds it (names included; staff only). */
export function staffCalendar(db, date) {
  const claims = claimsForDate(db, date);
  const sessions = new Map(db.prepare(`
    SELECT s.id, s.capacity, s.type,
      (SELECT COUNT(*) FROM registrations r WHERE r.session_id = s.id AND r.status IN ('pending','confirmed','checked_in')) AS reserved
    FROM sessions s WHERE s.date = ?`).all(date).map((s) => [s.id, s]));
  const blocks = new Map(db.prepare('SELECT * FROM blocks WHERE date = ?').all(date).map((b) => [b.id, b]));
  const courts = getCourts(db).map((court) => {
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
export function dailyReport(db, date) {
  const bookings = listBookings(db, { date });
  const byStatus = { pending: 0, confirmed: 0, declined: 0, cancelled: 0 };
  for (const b of bookings) byStatus[b.status] += 1;
  const confirmed = bookings.filter((b) => b.status === 'confirmed');
  const courts = getCourts(db);
  const hoursByCourt = courts.map((c) => ({
    courtId: c.id, name: c.name,
    hours: confirmed.reduce((n, b) => n + b.slots.filter((s) => s.courtId === c.id).length, 0),
  }));
  const regRows = db.prepare(`
    SELECT r.status, COUNT(*) AS n FROM registrations r JOIN sessions s ON s.id = r.session_id
     WHERE s.date = ? GROUP BY r.status`).all(date);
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
  const esc = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const head = ['Reference', 'Player', 'Mobile', 'Status', 'Source', 'Courts', 'Hours', 'Quoted total (PHP)'];
  const rows = report.records.map((r) => [r.reference, r.playerName, r.mobile, r.status, r.source, r.courts, r.hours, r.total]);
  return [head, ...rows].map((r) => r.map(esc).join(',')).join('\r\n');
}
