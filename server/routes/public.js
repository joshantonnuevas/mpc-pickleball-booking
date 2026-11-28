// Player-facing API. No authentication; never returns other players' details.
import { Router } from 'express';
import { getVenue, getCourts, describeHours, rateFor, equipmentAvailability } from '../services/venue.js';
import { dayAvailability } from '../services/availability.js';
import { parseSelection, buildQuote, submitPlayerRequest, findBookingForPlayer } from '../services/bookings.js';
import { listPublicSessions, requestSessionSpot, findRegistrationForPlayer } from '../services/sessions.js';
import { badRequest, notFound } from '../errors.js';
import { isValidDate, manilaNow } from '../time.js';
import { requireMobile, requireName, requireInt } from '../validate.js';
import { rateLimit } from '../rateLimit.js';

export function publicRoutes(db) {
  const r = Router();
  const lookupLimit = rateLimit({ windowMs: 10 * 60 * 1000, max: 30 });

  r.get('/venue', (_req, res) => {
    const date = manilaNow().date;
    res.json({
      venue: getVenue(db),
      courts: getCourts(db).map((c) => ({
        id: c.id, name: c.name, mode: c.mode, hoursLabel: describeHours(c),
        weekdayRate: c.weekday_rate, weekendRate: c.weekend_rate,
      })),
      today: date,
      now: manilaNow(),
      todayRates: getCourts(db).map((c) => ({ id: c.id, rate: rateFor(c, date) })),
    });
  });

  r.get('/availability', (req, res) => {
    const { date } = req.query;
    if (!isValidDate(date)) throw badRequest('Choose a valid date.');
    res.json({ date, now: manilaNow(), courts: dayAvailability(db, date), equipment: equipmentAvailability(db, date) });
  });

  // Price a selection with current settings (used to refresh the review panel).
  r.post('/quote', (req, res) => {
    res.json(buildQuote(db, parseSelection(req.body)));
  });

  r.post('/bookings', (req, res) => {
    const selection = parseSelection(req.body);
    const name = requireName(req.body.name);
    const mobile = requireMobile(req.body.mobile);
    const result = submitPlayerRequest(db, { selection, name, mobile });
    res.status(201).json(result);
  });

  r.get('/sessions', (req, res) => {
    const { date, kind = 'open_play', level = 'all' } = req.query;
    if (!isValidDate(date)) throw badRequest('Choose a valid date.');
    const sessions = listPublicSessions(db, { date, kind, level });
    // Help the player when a day is empty: point to the next day that has sessions.
    let nextDate = null;
    if (sessions.length === 0) {
      const types = kind === 'coaching' ? ['clinic', 'private_lesson'] : ['open_play'];
      nextDate = db.prepare(`SELECT MIN(date) AS d FROM sessions WHERE status = 'published' AND date > ? AND date >= ?
                              AND type IN (${types.map(() => '?').join(',')})`).get(date, manilaNow().date, ...types).d;
    }
    res.json({ sessions, nextDate });
  });

  r.post('/sessions/:id/requests', (req, res) => {
    const result = requestSessionSpot(db, {
      sessionId: requireInt(req.params.id, 'session', { min: 1 }),
      name: requireName(req.body.name),
      mobile: requireMobile(req.body.mobile),
      intent: req.body.intent === 'waitlist' ? 'waitlist' : 'spot',
    });
    res.status(201).json(result);
  });

  // Status lookup needs BOTH reference and mobile. A miss on either returns the
  // same generic 404, so the endpoint can't be used to probe references.
  r.post('/lookup', lookupLimit, (req, res) => {
    const reference = String(req.body.reference || '').trim().toUpperCase();
    const mobile = requireMobile(req.body.mobile);
    const found = findBookingForPlayer(db, reference, mobile) || findRegistrationForPlayer(db, reference, mobile);
    if (!found) throw notFound('We couldn’t find a request with that reference and mobile number.');
    res.json(found);
  });

  return r;
}
