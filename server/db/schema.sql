-- Pickleball booking schema (SQLite).
-- Times are stored as Cebu local date ('YYYY-MM-DD') + whole hour (0-23).
-- Asia/Manila has no daylight saving, so a (date, hour) pair is unambiguous.

PRAGMA foreign_keys = ON;

-- Venue profile: a single row read by the player and staff apps.
CREATE TABLE IF NOT EXISTS venue (
  id            INTEGER PRIMARY KEY CHECK (id = 1),
  name          TEXT NOT NULL,
  initials      TEXT NOT NULL,
  location      TEXT NOT NULL DEFAULT '',
  contact       TEXT NOT NULL DEFAULT '',
  instructions  TEXT NOT NULL DEFAULT '',
  show_open_play INTEGER NOT NULL DEFAULT 1,
  show_coaching  INTEGER NOT NULL DEFAULT 1,
  timezone      TEXT NOT NULL DEFAULT 'Asia/Manila',
  currency      TEXT NOT NULL DEFAULT 'PHP'
);

CREATE TABLE IF NOT EXISTS courts (
  id            INTEGER PRIMARY KEY,
  name          TEXT NOT NULL,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  -- open24: every hour; custom: open_hour..close_hour (wraps past midnight if close <= open); closed: no hours
  mode          TEXT NOT NULL DEFAULT 'open24' CHECK (mode IN ('open24','custom','closed')),
  open_hour     INTEGER NOT NULL DEFAULT 6  CHECK (open_hour BETWEEN 0 AND 23),
  close_hour    INTEGER NOT NULL DEFAULT 22 CHECK (close_hour BETWEEN 1 AND 24),
  weekday_rate  INTEGER NOT NULL CHECK (weekday_rate >= 0),
  weekend_rate  INTEGER NOT NULL CHECK (weekend_rate >= 0)
);

CREATE TABLE IF NOT EXISTS equipment (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  unit        TEXT NOT NULL DEFAULT 'booking',  -- label only: "₱80 / booking"
  price       INTEGER NOT NULL CHECK (price >= 0),
  stock       INTEGER NOT NULL CHECK (stock >= 0), -- units available per day
  enabled     INTEGER NOT NULL DEFAULT 1,
  sort_order  INTEGER NOT NULL DEFAULT 0
);

-- One private court request = one booking row = one reference.
CREATE TABLE IF NOT EXISTS bookings (
  id              INTEGER PRIMARY KEY,
  reference       TEXT NOT NULL UNIQUE,
  player_name     TEXT NOT NULL,
  mobile          TEXT NOT NULL,
  date            TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('pending','confirmed','declined','cancelled')),
  source          TEXT NOT NULL DEFAULT 'online' CHECK (source IN ('online','walk_in','phone','messenger')),
  court_total     INTEGER NOT NULL,
  equipment_total INTEGER NOT NULL,
  total           INTEGER NOT NULL,
  staff_note      TEXT NOT NULL DEFAULT '',
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_bookings_date ON bookings(date, status);

-- Each booked hour with the rate quoted at submission (never recalculated).
CREATE TABLE IF NOT EXISTS booking_slots (
  id          INTEGER PRIMARY KEY,
  booking_id  INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  court_id    INTEGER NOT NULL REFERENCES courts(id),
  date        TEXT NOT NULL,
  hour        INTEGER NOT NULL CHECK (hour BETWEEN 0 AND 23),
  rate        INTEGER NOT NULL,
  UNIQUE (booking_id, court_id, hour)
);

-- Add-ons with the unit price quoted at submission.
CREATE TABLE IF NOT EXISTS booking_items (
  id            INTEGER PRIMARY KEY,
  booking_id    INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  equipment_id  INTEGER NOT NULL REFERENCES equipment(id),
  name          TEXT NOT NULL,
  qty           INTEGER NOT NULL CHECK (qty > 0),
  unit_price    INTEGER NOT NULL,
  line_total    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id          INTEGER PRIMARY KEY,
  type        TEXT NOT NULL CHECK (type IN ('open_play','clinic','private_lesson')),
  title       TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  court_id    INTEGER NOT NULL REFERENCES courts(id),
  date        TEXT NOT NULL,
  start_hour  INTEGER NOT NULL CHECK (start_hour BETWEEN 0 AND 23),
  end_hour    INTEGER NOT NULL CHECK (end_hour BETWEEN 1 AND 24),
  skill_level TEXT NOT NULL CHECK (skill_level IN ('Beginner','Intermediate','Advanced','All levels')),
  fee         INTEGER NOT NULL CHECK (fee >= 0),
  capacity    INTEGER NOT NULL CHECK (capacity > 0),
  coach       TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published','cancelled')),
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (end_hour > start_hour)
);
CREATE INDEX IF NOT EXISTS idx_sessions_date ON sessions(date, status);

CREATE TABLE IF NOT EXISTS registrations (
  id          INTEGER PRIMARY KEY,
  reference   TEXT NOT NULL UNIQUE,
  session_id  INTEGER NOT NULL REFERENCES sessions(id),
  player_name TEXT NOT NULL,
  mobile      TEXT NOT NULL,
  -- pending/confirmed/checked_in use capacity; waitlisted does not; declined/released are closed.
  status      TEXT NOT NULL CHECK (status IN ('pending','confirmed','checked_in','waitlisted','declined','released')),
  fee         INTEGER NOT NULL,  -- fee quoted at request time
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- One active registration per mobile number per session.
CREATE UNIQUE INDEX IF NOT EXISTS uq_active_registration
  ON registrations(session_id, mobile)
  WHERE status IN ('pending','confirmed','checked_in','waitlisted');

-- Capacity guard enforced by the database itself, so two simultaneous
-- requests can never both take the last spot (also guards promotions).
CREATE TRIGGER IF NOT EXISTS trg_registration_capacity_insert
BEFORE INSERT ON registrations
WHEN NEW.status IN ('pending','confirmed','checked_in')
BEGIN
  SELECT RAISE(ABORT, 'SESSION_FULL')
  WHERE (SELECT COUNT(*) FROM registrations
          WHERE session_id = NEW.session_id AND status IN ('pending','confirmed','checked_in'))
        >= (SELECT capacity FROM sessions WHERE id = NEW.session_id);
END;

CREATE TRIGGER IF NOT EXISTS trg_registration_capacity_update
BEFORE UPDATE OF status ON registrations
WHEN NEW.status IN ('pending','confirmed','checked_in')
 AND OLD.status NOT IN ('pending','confirmed','checked_in')
BEGIN
  SELECT RAISE(ABORT, 'SESSION_FULL')
  WHERE (SELECT COUNT(*) FROM registrations
          WHERE session_id = NEW.session_id AND status IN ('pending','confirmed','checked_in'))
        >= (SELECT capacity FROM sessions WHERE id = NEW.session_id);
END;

CREATE TABLE IF NOT EXISTS blocks (
  id          INTEGER PRIMARY KEY,
  court_id    INTEGER NOT NULL REFERENCES courts(id),
  date        TEXT NOT NULL,
  start_hour  INTEGER NOT NULL CHECK (start_hour BETWEEN 0 AND 23),
  end_hour    INTEGER NOT NULL CHECK (end_hour BETWEEN 1 AND 24),
  reason      TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (end_hour > start_hour)
);

-- The single source of truth for "who holds this court hour".
-- Pending/confirmed bookings, published sessions and staff blocks all insert
-- one row per hour. The primary key makes double-booking impossible at the
-- database level, across every flow. Releasing a booking deletes its rows.
CREATE TABLE IF NOT EXISTS slot_claims (
  court_id    INTEGER NOT NULL REFERENCES courts(id),
  date        TEXT NOT NULL,
  hour        INTEGER NOT NULL CHECK (hour BETWEEN 0 AND 23),
  source_type TEXT NOT NULL CHECK (source_type IN ('booking','session','block')),
  source_id   INTEGER NOT NULL,
  PRIMARY KEY (court_id, date, hour)
);
CREATE INDEX IF NOT EXISTS idx_claims_source ON slot_claims(source_type, source_id);

-- Equipment stock guard: units held by active bookings on the same day may
-- not exceed stock.
CREATE TRIGGER IF NOT EXISTS trg_equipment_stock
BEFORE INSERT ON booking_items
BEGIN
  SELECT RAISE(ABORT, 'OUT_OF_STOCK')
  WHERE COALESCE((SELECT SUM(bi.qty) FROM booking_items bi
                    JOIN bookings b ON b.id = bi.booking_id
                   WHERE bi.equipment_id = NEW.equipment_id
                     AND b.status IN ('pending','confirmed')
                     AND b.date = (SELECT date FROM bookings WHERE id = NEW.booking_id)), 0)
        + NEW.qty > (SELECT stock FROM equipment WHERE id = NEW.equipment_id);
END;

CREATE TABLE IF NOT EXISTS counters (
  name  TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS staff_users (
  id            INTEGER PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS staff_sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL
);
