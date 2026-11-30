// Player-facing API. No authentication; never returns other players' details.
import { Router } from 'express';
import { getVenue, getCourts, describeHours, rateFor, equipmentAvailability } from '../services/venue.js';
import { dayAvailability } from '../services/availability.js';
import { parseSelection, buildQuote, submitPlayerRequest, findBookingForPlayer } from '../services/bookings.js';
import { listPublicSessions, nextSessionDate, requestSessionSpot, findRegistrationForPlayer } from '../services/sessions.js';
import { badRequest, notFound } from '../errors.js';
import { isValidDate, manilaNow } from '../time.js';
import { requireMobile, requireName, requireInt } from '../validate.js';
import { rateLimit } from '../rateLimit.js';

export function publicRoutes(db) {
  const r = Router();
  const lookupLimit = rateLimit(db, { name: 'lookup', windowMs: 10 * 60 * 1000, max: 30 });
  // Stops one person filling every court with fake pending requests.
  const requestLimit = rateLimit(db, { name: 'request', windowMs: 60 * 60 * 1000, max: 15,
    message: 'Too many requests from this device. Please contact the venue or try again later.' });

  r.get('/venue', async (_req, res) => {
    const now = manilaNow();
    const courts = await getCourts(db);
    res.json({
      venue: await getVenue(db),
      courts: courts.map((c) => ({
        id: c.id, name: c.name, mode: c.mode, hoursLabel: describeHours(c),
        weekdayRate: c.weekday_rate, weekendRate: c.weekend_rate,
      })),
      today: now.date,
      now,
      todayRates: courts.map((c) => ({ id: c.id, rate: rateFor(c, now.date) })),
    });
  });

  r.get('/availability', async (req, res) => {
    const { date } = req.query;
    if (!isValidDate(date)) throw badRequest('Choose a valid date.');
    res.json({ date, now: manilaNow(), courts: await dayAvailability(db, date), equipment: await equipmentAvailability(db, date) });
  });

  // Price a selection with current settings (used to refresh the review panel).
  r.post('/quote', async (req, res) => {
    res.json(await buildQuote(db, parseSelection(req.body)));
  });

  r.post('/bookings', requestLimit, async (req, res) => {
    const selection = parseSelection(req.body);
    const name = requireName(req.body.name);
    const mobile = requireMobile(req.body.mobile);
    res.status(201).json(await submitPlayerRequest(db, { selection, name, mobile }));
  });

  r.get('/sessions', async (req, res) => {
    const { date, kind = 'open_play', level = 'all' } = req.query;
    if (!isValidDate(date)) throw badRequest('Choose a valid date.');
    const sessions = await listPublicSessions(db, { date, kind, level });
    // Help the player when a day is empty: point to the next day that has sessions.
    const nextDate = sessions.length === 0 ? await nextSessionDate(db, { date, kind }) : null;
    res.json({ sessions, nextDate });
  });

  r.post('/sessions/:id/requests', requestLimit, async (req, res) => {
    const result = await requestSessionSpot(db, {
      sessionId: requireInt(req.params.id, 'session', { min: 1 }),
      name: requireName(req.body.name),
      mobile: requireMobile(req.body.mobile),
      intent: req.body.intent === 'waitlist' ? 'waitlist' : 'spot',
    });
    res.status(201).json(result);
  });

  // Status lookup needs BOTH reference and mobile. A miss on either returns the
  // same generic 404, so the endpoint can't be used to probe references.
  r.post('/lookup', lookupLimit, async (req, res) => {
    const reference = String(req.body.reference || '').trim().toUpperCase();
    const mobile = requireMobile(req.body.mobile);
    const found = (await findBookingForPlayer(db, reference, mobile)) || (await findRegistrationForPlayer(db, reference, mobile));
    if (!found) throw notFound('We couldn’t find a request with that reference and mobile number.');
    res.json(found);
  });

  return r;
}
