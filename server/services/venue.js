// Venue, court and equipment settings. Everything the apps show about the
// venue (name, hours, prices) is read from these rows, never hard-coded.
import { isWeekend } from '../time.js';

export const getVenue = (db) => db.one('SELECT * FROM venue WHERE id = 1');
export const getCourts = (db) => db.all('SELECT * FROM courts ORDER BY sort_order, id');
export const getCourt = (db, id) => db.one('SELECT * FROM courts WHERE id = $1', [id]);

export function getEquipment(db, { enabledOnly = false } = {}) {
  return db.all(`SELECT * FROM equipment ${enabledOnly ? 'WHERE enabled' : ''} ORDER BY sort_order, id`);
}

/** Hours (0-23) a court is open on any date. Custom hours wrap past midnight when close <= open. */
export function openHours(court) {
  if (court.mode === 'closed') return new Set();
  if (court.mode === 'open24') return new Set(Array.from({ length: 24 }, (_, h) => h));
  const hours = new Set();
  const { open_hour: open, close_hour: close } = court;
  for (let h = 0; h < 24; h++) {
    const inside = close > open ? h >= open && h < close : h >= open || h < close;
    if (inside) hours.add(h);
  }
  return hours;
}

export function rateFor(court, date) {
  return isWeekend(date) ? court.weekend_rate : court.weekday_rate;
}

export function describeHours(court) {
  if (court.mode === 'open24') return 'Open 24 hours';
  if (court.mode === 'closed') return 'Closed';
  const fmt = (h) => `${h % 12 === 0 ? 12 : h % 12}:00 ${h % 24 < 12 ? 'AM' : 'PM'}`;
  return `${fmt(court.open_hour)}–${fmt(court.close_hour)}`;
}

/** Units of each equipment item held by pending/confirmed bookings on a date. */
export async function equipmentHeld(db, date, excludeBookingId = null) {
  const rows = await db.all(`
    SELECT bi.equipment_id AS id, SUM(bi.qty)::int AS held
      FROM booking_items bi JOIN bookings b ON b.id = bi.booking_id
     WHERE b.date = $1 AND b.status IN ('pending','confirmed') AND b.id IS DISTINCT FROM $2
     GROUP BY bi.equipment_id`, [date, excludeBookingId]);
  return new Map(rows.map((r) => [r.id, r.held]));
}

export async function equipmentAvailability(db, date) {
  const held = await equipmentHeld(db, date);
  return (await getEquipment(db, { enabledOnly: true })).map((e) => ({
    ...e,
    available: Math.max(0, e.stock - (held.get(e.id) || 0)),
  }));
}
