// Private court bookings: quoting, submitting, staff decisions, lookup.
import { writeTx, nextCounter } from '../db/index.js';
import { badRequest, conflict, notFound, translateDbError } from '../errors.js';
import { getCourts, getEquipment, getVenue, openHours, rateFor, equipmentHeld } from './venue.js';
import { isPast, isValidDate, manilaNow, formatHour } from '../time.js';
import { requireInt } from '../validate.js';

const ACTIVE = ['pending', 'confirmed'];

/** Parse and sanity-check the shape of a selection (not availability). */
export function parseSelection(body) {
  if (!isValidDate(body?.date)) throw badRequest('Choose a valid date.', { field: 'date' });
  const slots = Array.isArray(body.slots) ? body.slots : [];
  if (slots.length === 0) throw badRequest('Select at least one court hour.', { field: 'slots' });
  if (slots.length > 48) throw badRequest('Too many hours in one request.', { field: 'slots' });
  const seen = new Set();
  const parsedSlots = slots.map((s) => {
    const courtId = requireInt(s.courtId, 'court', { min: 1 });
    const hour = requireInt(s.hour, 'hour', { min: 0, max: 23 });
    const key = `${courtId}:${hour}`;
    if (seen.has(key)) throw badRequest('The same court hour was selected twice.', { field: 'slots' });
    seen.add(key);
    return { courtId, hour, expectedRate: s.rate === undefined ? undefined : Number(s.rate) };
  });
  const parsedItems = (Array.isArray(body.items) ? body.items : [])
    .map((i) => ({
      equipmentId: requireInt(i.equipmentId, 'equipment', { min: 1 }),
      qty: requireInt(i.qty, 'quantity', { min: 0, max: 50 }),
      expectedPrice: i.unitPrice === undefined ? undefined : Number(i.unitPrice),
    }))
    .filter((i) => i.qty > 0);
  return { date: body.date, slots: parsedSlots, items: parsedItems };
}

/**
 * Price a selection with current settings and list anything that can't be
 * booked. Never throws for availability problems: it returns them so the
 * player can be told exactly what to revise.
 */
export function buildQuote(db, { date, slots, items }, { now = manilaNow(), excludeBookingId = null } = {}) {
  const courts = new Map(getCourts(db).map((c) => [c.id, c]));
  const equipment = new Map(getEquipment(db).map((e) => [e.id, e]));
  const claimStmt = db.prepare('SELECT source_type, source_id FROM slot_claims WHERE court_id = ? AND date = ? AND hour = ?');
  const problems = [];
  const lines = [];

  for (const s of [...slots].sort((a, b) => a.courtId - b.courtId || a.hour - b.hour)) {
    const court = courts.get(s.courtId);
    if (!court) { problems.push({ type: 'slot', courtId: s.courtId, hour: s.hour, reason: 'Court not found' }); continue; }
    const label = `${court.name} · ${formatHour(s.hour)}–${formatHour(s.hour + 1)}`;
    const claim = claimStmt.get(s.courtId, date, s.hour);
    let reason = null;
    if (!openHours(court).has(s.hour)) reason = 'Court is closed at this hour';
    else if (claim && !(claim.source_type === 'booking' && claim.source_id === excludeBookingId)) reason = 'Already booked or held';
    else if (isPast(date, s.hour, now)) reason = 'This time has passed';
    if (reason) problems.push({ type: 'slot', courtId: s.courtId, hour: s.hour, label, reason });
    lines.push({ courtId: court.id, courtName: court.name, hour: s.hour, rate: rateFor(court, date), expectedRate: s.expectedRate });
  }

  const held = equipmentHeld(db, date, excludeBookingId);
  const itemLines = [];
  for (const i of items) {
    const e = equipment.get(i.equipmentId);
    if (!e || !e.enabled) { problems.push({ type: 'item', equipmentId: i.equipmentId, reason: 'Item is not available' }); continue; }
    const available = e.stock - (held.get(e.id) || 0);
    if (i.qty > available) {
      problems.push({ type: 'item', equipmentId: e.id, label: e.name, reason: `Only ${Math.max(0, available)} left for this date` });
    }
    itemLines.push({ equipmentId: e.id, name: e.name, qty: i.qty, unitPrice: e.price, lineTotal: e.price * i.qty, expectedPrice: i.expectedPrice });
  }

  const courtTotal = lines.reduce((sum, l) => sum + l.rate, 0);
  const equipmentTotal = itemLines.reduce((sum, l) => sum + l.lineTotal, 0);
  const priceChanged =
    lines.some((l) => l.expectedRate !== undefined && l.expectedRate !== l.rate) ||
    itemLines.some((l) => l.expectedPrice !== undefined && l.expectedPrice !== l.unitPrice);

  const strip = ({ expectedRate, expectedPrice, ...rest }) => rest;
  return {
    date, lines: lines.map(strip), items: itemLines.map(strip),
    courtTotal, equipmentTotal, total: courtTotal + equipmentTotal, problems, priceChanged,
  };
}

function newReference(db) {
  const { initials } = getVenue(db);
  return `${initials}-${nextCounter(db, 'booking', 1001)}`;
}

/** Insert a booking, its quoted lines and its slot claims. Caller holds the write transaction. */
function insertBooking(db, { quote, name, mobile, status, source }) {
  const reference = newReference(db);
  const { id } = db.prepare(`
    INSERT INTO bookings (reference, player_name, mobile, date, status, source, court_total, equipment_total, total)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`)
    .get(reference, name, mobile, quote.date, status, source, quote.courtTotal, quote.equipmentTotal, quote.total);
  const slotStmt = db.prepare('INSERT INTO booking_slots (booking_id, court_id, date, hour, rate) VALUES (?, ?, ?, ?, ?)');
  const claimStmt = db.prepare("INSERT INTO slot_claims (court_id, date, hour, source_type, source_id) VALUES (?, ?, ?, 'booking', ?)");
  for (const l of quote.lines) {
    slotStmt.run(id, l.courtId, quote.date, l.hour, l.rate);
    claimStmt.run(l.courtId, quote.date, l.hour, id); // PRIMARY KEY rejects any double claim
  }
  const itemStmt = db.prepare('INSERT INTO booking_items (booking_id, equipment_id, name, qty, unit_price, line_total) VALUES (?, ?, ?, ?, ?, ?)');
  for (const i of quote.items) itemStmt.run(id, i.equipmentId, i.name, i.qty, i.unitPrice, i.lineTotal);
  return { id, reference };
}

/**
 * Player submission. All-or-nothing: if any hour or item is unavailable, or a
 * price differs from what the player reviewed, nothing is saved.
 */
export function submitPlayerRequest(db, { selection, name, mobile, now = manilaNow() }) {
  try {
    return writeTx(db, () => {
      const quote = buildQuote(db, selection, { now });
      if (quote.problems.length) {
        throw conflict('UNAVAILABLE', 'Some of your selections are no longer available. Nothing was booked.', { quote });
      }
      if (quote.priceChanged) {
        throw conflict('PRICE_CHANGED', 'Prices changed since you started. Please review the updated total.', { quote });
      }
      const { id, reference } = insertBooking(db, { quote, name, mobile, status: 'pending', source: 'online' });
      return { id, reference, status: 'pending', quote };
    });
  } catch (err) {
    throw translateDbError(err);
  }
}

/** Staff manual booking: saved as confirmed. Same overlap rules as players. */
export function createManualBooking(db, { selection, name, mobile, source, now = manilaNow() }) {
  try {
    return writeTx(db, () => {
      const quote = buildQuote(db, selection, { now });
      if (quote.problems.length) {
        throw conflict('UNAVAILABLE', 'Some selected hours are not available.', { quote });
      }
      const { id, reference } = insertBooking(db, { quote, name, mobile, status: 'confirmed', source });
      return { id, reference, status: 'confirmed', quote };
    });
  } catch (err) {
    throw translateDbError(err);
  }
}

const TRANSITIONS = {
  confirm: { from: ['pending'], to: 'confirmed' },
  decline: { from: ['pending'], to: 'declined' },
  cancel: { from: ['confirmed'], to: 'cancelled' },
};

/** Confirm / decline / cancel a whole request. Declining or cancelling frees its hours. */
export function changeBookingStatus(db, id, action, note = '') {
  const t = TRANSITIONS[action];
  if (!t) throw badRequest('Unknown action.');
  return writeTx(db, () => {
    const b = db.prepare('SELECT * FROM bookings WHERE id = ?').get(id);
    if (!b) throw notFound('Booking not found.');
    if (!t.from.includes(b.status)) {
      throw conflict('INVALID_STATUS', `A ${b.status} booking can't be ${t.to}.`);
    }
    db.prepare("UPDATE bookings SET status = ?, staff_note = ?, updated_at = datetime('now') WHERE id = ?").run(t.to, note, id);
    if (!ACTIVE.includes(t.to)) {
      db.prepare("DELETE FROM slot_claims WHERE source_type = 'booking' AND source_id = ?").run(id);
    }
    return getBookingDetail(db, id);
  });
}

export function getBookingDetail(db, id) {
  const b = db.prepare('SELECT * FROM bookings WHERE id = ?').get(id);
  if (!b) return null;
  const slots = db.prepare(`
    SELECT bs.court_id AS courtId, c.name AS courtName, bs.hour, bs.rate
      FROM booking_slots bs JOIN courts c ON c.id = bs.court_id
     WHERE bs.booking_id = ? ORDER BY c.sort_order, bs.hour`).all(id);
  const items = db.prepare('SELECT equipment_id AS equipmentId, name, qty, unit_price AS unitPrice, line_total AS lineTotal FROM booking_items WHERE booking_id = ?').all(id);
  return { ...b, slots, items };
}

export function listBookings(db, { date, status } = {}) {
  const where = [];
  const args = [];
  if (date) { where.push('date = ?'); args.push(date); }
  if (status) { where.push('status = ?'); args.push(status); }
  const rows = db.prepare(`SELECT id FROM bookings ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY date, id`).all(...args);
  return rows.map((r) => getBookingDetail(db, r.id));
}

/** Player status lookup. Both reference and mobile must match, otherwise nothing is revealed. */
export function findBookingForPlayer(db, reference, mobile) {
  const b = db.prepare('SELECT id FROM bookings WHERE reference = ? AND mobile = ?').get(reference, mobile);
  if (!b) return null;
  const d = getBookingDetail(db, b.id);
  return {
    kind: 'court', reference: d.reference, status: d.status, playerName: d.player_name, date: d.date,
    slots: d.slots, items: d.items, courtTotal: d.court_total, equipmentTotal: d.equipment_total, total: d.total,
    createdAt: d.created_at,
  };
}
