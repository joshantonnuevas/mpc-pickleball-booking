// Builds the per-court, per-hour picture of a day from the slot_claims table.
import { getCourts, openHours, rateFor, describeHours } from './venue.js';
import { isPast, manilaNow } from '../time.js';

/** All claims for a date, keyed "courtId:hour", joined with what holds them. */
export async function claimsForDate(db, date) {
  const rows = await db.all(`
    SELECT c.court_id, c.hour, c.source_type, c.source_id,
           b.status AS booking_status, b.reference AS booking_ref, b.player_name,
           s.title AS session_title, s.type AS session_type,
           k.reason AS block_reason
      FROM slot_claims c
      LEFT JOIN bookings b ON c.source_type = 'booking' AND b.id = c.source_id
      LEFT JOIN sessions s ON c.source_type = 'session' AND s.id = c.source_id
      LEFT JOIN blocks   k ON c.source_type = 'block'   AND k.id = c.source_id
     WHERE c.date = $1`, [date]);
  return new Map(rows.map((r) => [`${r.court_id}:${r.hour}`, r]));
}

/**
 * Player-facing status of every hour on every court.
 * status: available | pending | booked | closed | past
 * (Private details such as names are never included here.)
 */
export async function dayAvailability(db, date, now = manilaNow()) {
  const claims = await claimsForDate(db, date);
  return (await getCourts(db)).map((court) => {
    const open = openHours(court);
    const slots = [];
    for (let hour = 0; hour < 24; hour++) {
      const claim = claims.get(`${court.id}:${hour}`);
      let status = 'available';
      let label = 'Available';
      if (!open.has(hour)) { status = 'closed'; label = 'Closed'; }
      else if (claim?.source_type === 'block') { status = 'closed'; label = 'Closed'; }
      else if (claim?.source_type === 'session') { status = 'booked'; label = 'Booked · session'; }
      else if (claim?.source_type === 'booking') {
        status = claim.booking_status === 'pending' ? 'pending' : 'booked';
        label = status === 'pending' ? 'Pending' : 'Booked';
      } else if (isPast(date, hour, now)) { status = 'past'; label = 'Past'; }
      slots.push({ hour, status, label });
    }
    return {
      id: court.id, name: court.name, mode: court.mode, hoursLabel: describeHours(court),
      rate: rateFor(court, date), slots,
    };
  });
}
