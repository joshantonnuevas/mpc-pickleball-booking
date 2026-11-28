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

  r.get('/settings', (_req, res) => {
    res.json({
      venue: getVenue(db),
      courts: getCourts(db).map((c) => ({ ...c, hoursLabel: describeHours(c) })),
      equipment: getEquipment(db),
      blockReasons: BLOCK_REASONS,
    });
  });
  r.put('/venue', (req, res) => { updateVenue(db, req.body); res.json({ venue: getVenue(db) }); });
  r.put('/courts/:id', (req, res) => res.json(updateCourt(db, idParam(req), req.body)));
  r.put('/equipment/:id', (req, res) => { updateEquipment(db, idParam(req), req.body); res.json({ ok: true }); });

  r.get('/calendar', (req, res) => res.json(staffCalendar(db, dateParam(req))));

  r.get('/bookings', (req, res) => {
    const { status, date } = req.query;
    res.json({ bookings: listBookings(db, { status: status || undefined, date: date || undefined }) });
  });
  r.get('/bookings/:id', (req, res) => {
    const b = getBookingDetail(db, idParam(req));
    if (!b) throw notFound('Booking not found.');
    res.json(b);
  });
  r.post('/bookings', (req, res) => {
    const source = SOURCES.includes(req.body.source) ? req.body.source : 'walk_in';
    const result = createManualBooking(db, {
      selection: parseSelection(req.body), name: requireName(req.body.name), mobile: requireMobile(req.body.mobile), source,
    });
    res.status(201).json(result);
  });
  for (const action of ['confirm', 'decline', 'cancel']) {
    r.post(`/bookings/:id/${action}`, (req, res) => res.json(changeBookingStatus(db, idParam(req), action, String(req.body?.note || '').slice(0, 300))));
  }

  r.post('/blocks', (req, res) => res.status(201).json(createBlock(db, req.body)));
  r.delete('/blocks/:id', (req, res) => res.json(deleteBlock(db, idParam(req))));

  r.get('/sessions', (req, res) => res.json({ sessions: listStaffSessions(db, { date: dateParam(req) }) }));
  r.post('/sessions', (req, res) => res.status(201).json(createSession(db, parseSessionInput(req.body))));
  r.post('/sessions/:id/cancel', (req, res) => res.json(cancelSession(db, idParam(req))));
  for (const action of ['confirm', 'decline', 'check_in', 'release', 'promote']) {
    r.post(`/registrations/:id/${action}`, (req, res) => res.json(changeRegistrationStatus(db, idParam(req), action)));
  }

  r.get('/reports', (req, res) => res.json(dailyReport(db, dateParam(req))));
  r.get('/reports.csv', (req, res) => {
    const date = dateParam(req);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="bookings-${date}.csv"`);
    res.send(`﻿${reportCsv(dailyReport(db, date))}`);
  });

  return r;
}
