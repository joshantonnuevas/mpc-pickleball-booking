// Open Play and coaching sessions, registrations and the waitlist.
import { nextRef } from '../db/index.js';
import { badRequest, conflict, notFound, translateDbError } from '../errors.js';
import { getCourt, getVenue, openHours } from './venue.js';
import { isPast, isValidDate, manilaNow, formatHour } from '../time.js';
import { requireInt, requireText } from '../validate.js';

export const SESSION_TYPES = ['open_play', 'clinic', 'private_lesson'];
export const SKILL_LEVELS = ['Beginner', 'Intermediate', 'Advanced', 'All levels'];

const count = (status) => `(SELECT count(*)::int FROM registrations r WHERE r.session_id = s.id AND r.status IN (${status}))`;
const SESSION_SELECT = `
  SELECT s.*, c.name AS court_name,
    ${count("'pending','confirmed','checked_in'")} AS reserved,
    ${count("'pending'")}    AS pending_count,
    ${count("'confirmed'")}  AS confirmed_count,
    ${count("'checked_in'")} AS checked_in_count,
    ${count("'waitlisted'")} AS waitlisted_count
  FROM sessions s JOIN courts c ON c.id = s.court_id`;

/** Public list. kind = 'open_play' | 'coaching'. */
export async function listPublicSessions(db, { date, kind, level }) {
  const types = kind === 'coaching' ? ['clinic', 'private_lesson'] : ['open_play'];
  const args = [date, types];
  let sql = `${SESSION_SELECT} WHERE s.status = 'published' AND s.date = $1 AND s.type = ANY($2)`;
  if (level && level !== 'all') { args.push(level); sql += ' AND s.skill_level = $3'; }
  sql += ' ORDER BY s.start_hour, c.sort_order';
  const now = manilaNow();
  return (await db.all(sql, args)).map((s) => ({
    id: s.id, type: s.type, title: s.title, description: s.description, courtName: s.court_name,
    date: s.date, startHour: s.start_hour, endHour: s.end_hour, skillLevel: s.skill_level,
    fee: s.fee, capacity: s.capacity, coach: s.coach, remaining: Math.max(0, s.capacity - s.reserved),
    started: isPast(s.date, s.start_hour, now),
  }));
}

/** First later date with published sessions of this kind (for the empty state). */
export async function nextSessionDate(db, { date, kind }) {
  const types = kind === 'coaching' ? ['clinic', 'private_lesson'] : ['open_play'];
  const row = await db.one(`SELECT min(date) AS d FROM sessions WHERE status = 'published' AND date > $1 AND date >= $2 AND type = ANY($3)`,
    [date, manilaNow().date, types]);
  return row?.d || null;
}

export async function listStaffSessions(db, { date }) {
  const sessions = await db.all(`${SESSION_SELECT} WHERE s.date = $1 ORDER BY s.status DESC, s.start_hour, c.sort_order`, [date]);
  const regs = await db.all(`
    SELECT * FROM registrations WHERE session_id IN (SELECT id FROM sessions WHERE date = $1)
    ORDER BY CASE status WHEN 'checked_in' THEN 0 WHEN 'confirmed' THEN 1 WHEN 'pending' THEN 2 WHEN 'waitlisted' THEN 3 ELSE 4 END, id`, [date]);
  return sessions.map((s) => ({ ...s, remaining: Math.max(0, s.capacity - s.reserved), roster: regs.filter((r) => r.session_id === s.id) }));
}

export function parseSessionInput(body) {
  const type = String(body.type);
  if (!SESSION_TYPES.includes(type)) throw badRequest('Choose a session type.', { field: 'type' });
  if (!isValidDate(body.date)) throw badRequest('Choose a valid date.', { field: 'date' });
  const skillLevel = String(body.skillLevel);
  if (!SKILL_LEVELS.includes(skillLevel)) throw badRequest('Choose a skill level.', { field: 'skillLevel' });
  const startHour = requireInt(body.startHour, 'start time', { min: 0, max: 23 });
  const endHour = requireInt(body.endHour, 'end time', { min: 1, max: 24 });
  if (endHour <= startHour) throw badRequest('End time must be after start time.', { field: 'endHour' });
  const capacity = type === 'private_lesson' ? 1 : requireInt(body.capacity, 'capacity', { min: 1, max: 64 });
  const coach = requireText(body.coach, 'Coach', { max: 80, required: type !== 'open_play' });
  return {
    type, date: body.date, startHour, endHour, skillLevel, capacity, coach,
    title: requireText(body.title, 'Title', { max: 80 }),
    description: requireText(body.description, 'Description', { max: 300, required: false }),
    courtId: requireInt(body.courtId, 'court', { min: 1 }),
    fee: requireInt(body.fee, 'fee', { min: 0, max: 1_000_000 }),
  };
}

/** Describe what already occupies the hours a session/block wants. */
export async function findConflicts(db, courtId, date, startHour, endHour) {
  const rows = await db.all(`SELECT hour, source_type FROM slot_claims
     WHERE court_id = $1 AND date = $2 AND hour >= $3 AND hour < $4 ORDER BY hour`, [courtId, date, startHour, endHour]);
  return rows.map((c) => `${formatHour(c.hour)} (${c.source_type === 'booking' ? 'court booking' : c.source_type === 'session' ? 'another session' : 'blocked'})`);
}

export async function claimHours(tx, { courtId, date, startHour, endHour, sourceType, sourceId }) {
  for (let h = startHour; h < endHour; h++) {
    await tx.run('INSERT INTO slot_claims (court_id, date, hour, source_type, source_id) VALUES ($1, $2, $3, $4, $5)', [courtId, date, h, sourceType, sourceId]);
  }
}

export async function createSession(db, input, now = manilaNow()) {
  try {
    return await db.tx(async (tx) => {
      const court = await getCourt(tx, input.courtId);
      if (!court) throw badRequest('Court not found.', { field: 'courtId' });
      if (isPast(input.date, input.startHour, now)) throw badRequest('That start time has already passed.', { field: 'startHour' });
      const open = openHours(court);
      for (let h = input.startHour; h < input.endHour; h++) {
        if (!open.has(h)) throw badRequest(`${court.name} is closed at ${formatHour(h)}. Change the court hours first.`, { field: 'startHour' });
      }
      const conflicts = await findConflicts(tx, court.id, input.date, input.startHour, input.endHour);
      if (conflicts.length) throw conflict('SLOT_TAKEN', `${court.name} is already in use at ${conflicts.join(', ')}.`);
      const { id } = await tx.one(`
        INSERT INTO sessions (type, title, description, court_id, date, start_hour, end_hour, skill_level, fee, capacity, coach)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [input.type, input.title, input.description, court.id, input.date, input.startHour, input.endHour,
        input.skillLevel, input.fee, input.capacity, input.coach]);
      await claimHours(tx, { courtId: court.id, date: input.date, startHour: input.startHour, endHour: input.endHour, sourceType: 'session', sourceId: id });
      return { id };
    });
  } catch (err) {
    throw translateDbError(err);
  }
}

/** Cancel a session: frees its court hours and closes its open registrations. */
export function cancelSession(db, id) {
  return db.tx(async (tx) => {
    const s = await tx.one('SELECT * FROM sessions WHERE id = $1 FOR UPDATE', [id]);
    if (!s) throw notFound('Session not found.');
    if (s.status === 'cancelled') throw conflict('INVALID_STATUS', 'Session is already cancelled.');
    await tx.run("UPDATE sessions SET status = 'cancelled' WHERE id = $1", [id]);
    await tx.run("DELETE FROM slot_claims WHERE source_type = 'session' AND source_id = $1", [id]);
    await tx.run(`UPDATE registrations SET status = 'released', updated_at = now()
                   WHERE session_id = $1 AND status IN ('pending','confirmed','checked_in','waitlisted')`, [id]);
    return { id };
  });
}

/**
 * Player asks for one spot. intent = 'spot' | 'waitlist'.
 * The session row is locked first, so simultaneous requests are handled one
 * after another and each sees the true number of spots left.
 * If they asked for a spot but the session filled up meanwhile, we refuse with
 * SESSION_FULL so the UI can offer the waitlist instead of silently queueing.
 */
export async function requestSessionSpot(db, { sessionId, name, mobile, intent, now = manilaNow() }) {
  try {
    return await db.tx(async (tx) => {
      const locked = await tx.one("SELECT id FROM sessions WHERE id = $1 AND status = 'published' FOR UPDATE", [sessionId]);
      if (!locked) throw notFound('Session not found.');
      const s = await tx.one(`${SESSION_SELECT} WHERE s.id = $1`, [sessionId]);
      if (isPast(s.date, s.start_hour, now)) throw conflict('SESSION_STARTED', 'This session has already started.');
      const full = s.reserved >= s.capacity;
      if (full && intent !== 'waitlist') {
        throw conflict('SESSION_FULL', 'This session just filled up. You can join the waitlist instead.', { remaining: 0 });
      }
      const status = full ? 'waitlisted' : 'pending';
      const { initials } = await getVenue(tx);
      const prefix = s.type === 'open_play' ? 'OP' : 'CO';
      const reference = `${initials}-${prefix}-${await nextRef(tx, `session_${prefix.toLowerCase()}_ref_seq`)}`;
      await tx.run('INSERT INTO registrations (reference, session_id, player_name, mobile, status, fee) VALUES ($1, $2, $3, $4, $5, $6)',
        [reference, s.id, name, mobile, status, s.fee]);
      return { reference, status };
    });
  } catch (err) {
    throw translateDbError(err);
  }
}

const REG_TRANSITIONS = {
  confirm: { from: ['pending'], to: 'confirmed' },
  decline: { from: ['pending', 'waitlisted'], to: 'declined' },
  check_in: { from: ['confirmed'], to: 'checked_in' },
  release: { from: ['pending', 'confirmed', 'checked_in'], to: 'released' },
  promote: { from: ['waitlisted'], to: 'confirmed' },
};

export async function changeRegistrationStatus(db, id, action) {
  const t = REG_TRANSITIONS[action];
  if (!t) throw badRequest('Unknown action.');
  try {
    return await db.tx(async (tx) => {
      const r = await tx.one('SELECT * FROM registrations WHERE id = $1 FOR UPDATE', [id]);
      if (!r) throw notFound('Registration not found.');
      if (!t.from.includes(r.status)) throw conflict('INVALID_STATUS', `Can't ${action.replace('_', ' ')} a ${r.status} registration.`);
      // The capacity trigger rejects a promotion when no spot is free.
      await tx.run('UPDATE registrations SET status = $1, updated_at = now() WHERE id = $2', [t.to, id]);
      return { id, status: t.to };
    });
  } catch (err) {
    const e = translateDbError(err);
    if (e.code === 'SESSION_FULL') e.message = 'No free spot yet. Release a spot before promoting from the waitlist.';
    throw e;
  }
}

export async function findRegistrationForPlayer(db, reference, mobile) {
  const r = await db.one(`
    SELECT r.*, s.title, s.type, s.date, s.start_hour, s.end_hour, s.skill_level, s.coach, s.status AS session_status, c.name AS court_name
      FROM registrations r JOIN sessions s ON s.id = r.session_id JOIN courts c ON c.id = s.court_id
     WHERE r.reference = $1 AND r.mobile = $2`, [reference, mobile]);
  if (!r) return null;
  let waitlistPosition = null;
  if (r.status === 'waitlisted') {
    waitlistPosition = (await db.one("SELECT count(*)::int AS n FROM registrations WHERE session_id = $1 AND status = 'waitlisted' AND id <= $2", [r.session_id, r.id])).n;
  }
  return {
    kind: 'session', reference: r.reference, status: r.status, playerName: r.player_name,
    title: r.title, sessionType: r.type, date: r.date, startHour: r.start_hour, endHour: r.end_hour,
    courtName: r.court_name, skillLevel: r.skill_level, coach: r.coach, fee: r.fee,
    sessionCancelled: r.session_status === 'cancelled', waitlistPosition, createdAt: r.created_at,
  };
}
