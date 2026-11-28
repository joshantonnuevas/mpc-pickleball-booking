// Private court bookings: quoting, submitting, staff decisions, lookup.
import { nextRef, isUniqueViolation } from '../db/index.js';
import { AppError, badRequest, conflict, notFound, translateDbError } from '../errors.js';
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
export async function buildQuote(db, { date, slots, items }, { now = manilaNow() } = {}) {
  const courts = new Map((await getCourts(db)).map((c) => [c.id, c]));
  const equipment = new Map((await getEquipment(db)).map((e) => [e.id, e]));
  const claimed = new Set((await db.all('SELECT court_id, hour FROM slot_claims WHERE date = $1', [date])).map((c) => `${c.court_id}:${c.hour}`));
  const problems = [];
  const lines = [];

  for (const s of [...slots].sort((a, b) => a.courtId - b.courtId || a.hour - b.hour)) {
    const court = courts.get(s.courtId);
    if (!court) { problems.push({ type: 'slot', courtId: s.courtId, hour: s.hour, reason: 'Court not found' }); continue; }
    const label = `${court.name} · ${formatHour(s.hour)}–${formatHour(s.hour + 1)}`;
    let reason = null;
    if (!openHours(court).has(s.hour)) reason = 'Court is closed at this hour';
    else if (claimed.has(`${s.courtId}:${s.hour}`)) reason = 'Already booked or held';
    else if (isPast(date, s.hour, now)) reason = 'This time has passed';
    if (reason) problems.push({ type: 'slot', courtId: s.courtId, hour: s.hour, label, reason });
    lines.push({ courtId: court.id, courtName: court.name, hour: s.hour, rate: rateFor(court, date), expectedRate: s.expectedRate });
  }

  const held = await equipmentHeld(db, date);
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

/** Insert a booking, its quoted lines and its slot claims inside the caller's transaction. */
async function insertBooking(tx, { quote, name, mobile, status, source }) {
  const { initials } = await getVenue(tx);
  const reference = `${initials}-${await nextRef(tx, 'booking_ref_seq')}`;
  const { id } = await tx.one(`
    INSERT INTO bookings (reference, player_name, mobile, date, status, source, court_total, equipment_total, total)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
  [reference, name, mobile, quote.date, status, source, quote.courtTotal, quote.equipmentTotal, quote.total]);
  for (const l of quote.lines) {
    await tx.run('INSERT INTO booking_slots (booking_id, court_id, date, hour, rate) VALUES ($1, $2, $3, $4, $5)', [id, l.courtId, quote.date, l.hour, l.rate]);
    // The slot_claims primary key rejects any double claim, even from a simultaneous request.
    await tx.run("INSERT INTO slot_claims (court_id, date, hour, source_type, source_id) VALUES ($1, $2, $3, 'booking', $4)", [l.courtId, quote.date, l.hour, id]);
  }
  for (const i of quote.items) {
    await tx.run('INSERT INTO booking_items (booking_id, equipment_id, name, qty, unit_price, line_total) VALUES ($1, $2, $3, $4, $5, $6)',
      [id, i.equipmentId, i.name, i.qty, i.unitPrice, i.lineTotal]);
  }
  return { id, reference };
}

/**
 * Shared by player and staff submissions. All-or-nothing: if any hour or item
 * is unavailable (including one taken by a simultaneous request a moment ago),
 * the transaction rolls back and the player gets an updated list of problems.
 */
async function submit(db, { selection, name, mobile, status, source, checkPrices, now }) {
  try {
    return await db.tx(async (tx) => {
      const quote = await buildQuote(tx, selection, { now });
      if (quote.problems.length) throw conflict('UNAVAILABLE', 'Some of your selections are no longer available. Nothing was booked.', { quote });
      if (checkPrices && quote.priceChanged) throw conflict('PRICE_CHANGED', 'Prices changed since you started. Please review the updated total.', { quote });
      const { id, reference } = await insertBooking(tx, { quote, name, mobile, status, source });
      return { id, reference, status, quote };
    });
  } catch (err) {
    if (err instanceof AppError) throw err;
    // Lost a race on a court hour or the last unit of stock: report it like any other conflict.
    if (isUniqueViolation(err, 'slot_claims_pkey') || /OUT_OF_STOCK/.test(err?.message)) {
      const quote = await buildQuote(db, selection, { now });
      throw conflict('UNAVAILABLE', 'Some of your selections were just taken by someone else. Nothing was booked.', { quote });
    }
    throw translateDbError(err);
  }
}

export const submitPlayerRequest = (db, { selection, name, mobile, now = manilaNow() }) =>
  submit(db, { selection, name, mobile, status: 'pending', source: 'online', checkPrices: true, now });

/** Staff manual booking: saved as confirmed. Same overlap rules as players. */
export const createManualBooking = (db, { selection, name, mobile, source, now = manilaNow() }) =>
  submit(db, { selection, name, mobile, status: 'confirmed', source, checkPrices: false, now });

const TRANSITIONS = {
  confirm: { from: ['pending'], to: 'confirmed' },
  decline: { from: ['pending'], to: 'declined' },
  cancel: { from: ['confirmed'], to: 'cancelled' },
};

/** Confirm / decline / cancel a whole request. Declining or cancelling frees its hours. */
export async function changeBookingStatus(db, id, action, note = '') {
  const t = TRANSITIONS[action];
  if (!t) throw badRequest('Unknown action.');
  await db.tx(async (tx) => {
    const b = await tx.one('SELECT * FROM bookings WHERE id = $1 FOR UPDATE', [id]);
    if (!b) throw notFound('Booking not found.');
    if (!t.from.includes(b.status)) throw conflict('INVALID_STATUS', `A ${b.status} booking can't be ${t.to}.`);
    await tx.run('UPDATE bookings SET status = $1, staff_note = $2, updated_at = now() WHERE id = $3', [t.to, note, id]);
    if (!ACTIVE.includes(t.to)) {
      await tx.run("DELETE FROM slot_claims WHERE source_type = 'booking' AND source_id = $1", [id]);
    }
  });
  return getBookingDetail(db, id);
}

export async function getBookingDetail(db, id) {
  const b = await db.one('SELECT * FROM bookings WHERE id = $1', [id]);
  if (!b) return null;
  const slots = await db.all(`
    SELECT bs.court_id AS "courtId", c.name AS "courtName", bs.hour, bs.rate
      FROM booking_slots bs JOIN courts c ON c.id = bs.court_id
     WHERE bs.booking_id = $1 ORDER BY c.sort_order, bs.hour`, [id]);
  const items = await db.all(`SELECT equipment_id AS "equipmentId", name, qty, unit_price AS "unitPrice", line_total AS "lineTotal"
                                FROM booking_items WHERE booking_id = $1 ORDER BY id`, [id]);
  return { ...b, slots, items };
}

export async function listBookings(db, { date, status } = {}) {
  const where = [];
  const args = [];
  if (date) { args.push(date); where.push(`date = $${args.length}`); }
  if (status) { args.push(status); where.push(`status = $${args.length}`); }
  const rows = await db.all(`SELECT id FROM bookings ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY date, id`, args);
  return Promise.all(rows.map((r) => getBookingDetail(db, r.id)));
}

/** Player status lookup. Both reference and mobile must match, otherwise nothing is revealed. */
export async function findBookingForPlayer(db, reference, mobile) {
  const b = await db.one('SELECT id FROM bookings WHERE reference = $1 AND mobile = $2', [reference, mobile]);
  if (!b) return null;
  const d = await getBookingDetail(db, b.id);
  return {
    kind: 'court', reference: d.reference, status: d.status, playerName: d.player_name, date: d.date,
    slots: d.slots, items: d.items, courtTotal: d.court_total, equipmentTotal: d.equipment_total, total: d.total,
    createdAt: d.created_at,
  };
}
