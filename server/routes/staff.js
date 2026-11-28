// Staff API. Mounted behind requireStaff, so every route here is authorised on the server.
import { Router } from 'express';
import { getVenue, getCourts, getEquipment, describeHours } from '../services/venue.js';
import { parseSelection, createManualBooking, changeBookingStatus, getBookingDetail, listBookings } from '../services/bookings.js';
import { listStaffSessions, parseSessionInput, createSession, cancelSession, changeRegistrationStatus } from '../services/sessions.js';
import { createBlock, deleteBlock, updateVenue, updateCourt, updateEquipment, staffCalendar, dailyReport, reportCsv, BLOCK_REASONS } from '../services/staffOps.js';
import { badRequest, notFound } from '../errors.js';
import { isValidDate } from '../time.js';
import { requireInt, requireMobile, requireName } from '../validate.js';

const SOURCES = ['walk_in', 'phone', 'messenger', 'online'];

export function staffRoutes(db) {
  const r = Router();
  const dateParam = (req) => {
    if (!isValidDate(req.query.date)) throw badRequest('Choose a valid date.');
    return req.query.date;
  };
  const idParam = (req) => requireInt(req.params.id, 'id', { min: 1 });

  r.get('/settings', async (_req, res) => {
    res.json({
      venue: await getVenue(db),
      courts: (await getCourts(db)).map((c) => ({ ...c, hoursLabel: describeHours(c) })),
      equipment: await getEquipment(db),
      blockReasons: BLOCK_REASONS,
    });
  });
  r.put('/venue', async (req, res) => { await updateVenue(db, req.body); res.json({ venue: await getVenue(db) }); });
  r.put('/courts/:id', async (req, res) => res.json(await updateCourt(db, idParam(req), req.body)));
  r.put('/equipment/:id', async (req, res) => { await updateEquipment(db, idParam(req), req.body); res.json({ ok: true }); });

  r.get('/calendar', async (req, res) => res.json(await staffCalendar(db, dateParam(req))));

  r.get('/bookings', async (req, res) => {
    const { status, date } = req.query;
    res.json({ bookings: await listBookings(db, { status: status || undefined, date: date || undefined }) });
  });
  r.get('/bookings/:id', async (req, res) => {
    const b = await getBookingDetail(db, idParam(req));
    if (!b) throw notFound('Booking not found.');
    res.json(b);
  });
  r.post('/bookings', async (req, res) => {
    const source = SOURCES.includes(req.body.source) ? req.body.source : 'walk_in';
    const result = await createManualBooking(db, {
      selection: parseSelection(req.body), name: requireName(req.body.name), mobile: requireMobile(req.body.mobile), source,
    });
    res.status(201).json(result);
  });
  for (const action of ['confirm', 'decline', 'cancel']) {
    r.post(`/bookings/:id/${action}`, async (req, res) => res.json(await changeBookingStatus(db, idParam(req), action, String(req.body?.note || '').slice(0, 300))));
  }

  r.post('/blocks', async (req, res) => res.status(201).json(await createBlock(db, req.body)));
  r.delete('/blocks/:id', async (req, res) => res.json(await deleteBlock(db, idParam(req))));

  r.get('/sessions', async (req, res) => res.json({ sessions: await listStaffSessions(db, { date: dateParam(req) }) }));
  r.post('/sessions', async (req, res) => res.status(201).json(await createSession(db, parseSessionInput(req.body))));
  r.post('/sessions/:id/cancel', async (req, res) => res.json(await cancelSession(db, idParam(req))));
  for (const action of ['confirm', 'decline', 'check_in', 'release', 'promote']) {
    r.post(`/registrations/:id/${action}`, async (req, res) => res.json(await changeRegistrationStatus(db, idParam(req), action)));
  }

  r.get('/reports', async (req, res) => res.json(await dailyReport(db, dateParam(req))));
  r.get('/reports.csv', async (req, res) => {
    const date = dateParam(req);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="bookings-${date}.csv"`);
    res.send(`\uFEFF${reportCsv(await dailyReport(db, date))}`);
  });

  return r;
}
