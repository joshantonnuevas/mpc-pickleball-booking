-- Pickleball booking schema (PostgreSQL / Supabase).
-- Safe to run more than once: every statement is idempotent.
-- Times are Cebu local: a calendar date plus a whole hour (0-23).
-- Asia/Manila has no daylight saving, so (date, hour) is unambiguous.

-- Venue profile: a single row read by the player and staff apps.
CREATE TABLE IF NOT EXISTS venue (
  id             integer PRIMARY KEY CHECK (id = 1),
  name           text NOT NULL,
  initials       text NOT NULL,
  location       text NOT NULL DEFAULT '',
  contact        text NOT NULL DEFAULT '',
  instructions   text NOT NULL DEFAULT '',
  show_open_play boolean NOT NULL DEFAULT true,
  show_coaching  boolean NOT NULL DEFAULT true,
  timezone       text NOT NULL DEFAULT 'Asia/Manila',
  currency       text NOT NULL DEFAULT 'PHP'
);

CREATE TABLE IF NOT EXISTS courts (
  id           integer PRIMARY KEY,
  name         text NOT NULL,
  sort_order   integer NOT NULL DEFAULT 0,
  -- open24: every hour; custom: open_hour..close_hour (wraps past midnight if close <= open); closed: no hours
  mode         text NOT NULL DEFAULT 'open24' CHECK (mode IN ('open24','custom','closed')),
  open_hour    integer NOT NULL DEFAULT 6  CHECK (open_hour BETWEEN 0 AND 23),
  close_hour   integer NOT NULL DEFAULT 22 CHECK (close_hour BETWEEN 1 AND 24),
  weekday_rate integer NOT NULL CHECK (weekday_rate >= 0),
  weekend_rate integer NOT NULL CHECK (weekend_rate >= 0)
);

CREATE TABLE IF NOT EXISTS equipment (
  id         integer PRIMARY KEY,
  name       text NOT NULL,
  unit       text NOT NULL DEFAULT 'booking',   -- label only: "₱80 per paddle"
  price      integer NOT NULL CHECK (price >= 0),
  stock      integer NOT NULL CHECK (stock >= 0), -- units available per day
  enabled    boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0
);

-- One private court request = one booking row = one reference.
CREATE TABLE IF NOT EXISTS bookings (
  id              serial PRIMARY KEY,
  reference       text NOT NULL UNIQUE,
  player_name     text NOT NULL,
  mobile          text NOT NULL,
  date            date NOT NULL,
  status          text NOT NULL CHECK (status IN ('pending','confirmed','declined','cancelled')),
  source          text NOT NULL DEFAULT 'online' CHECK (source IN ('online','walk_in','phone','messenger')),
  court_total     integer NOT NULL,
  equipment_total integer NOT NULL,
  total           integer NOT NULL,
  staff_note      text NOT NULL DEFAULT '',
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_bookings_date ON bookings(date, status);

-- Each booked hour with the rate quoted at submission (never recalculated).
CREATE TABLE IF NOT EXISTS booking_slots (
  id         serial PRIMARY KEY,
  booking_id integer NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  court_id   integer NOT NULL REFERENCES courts(id),
  date       date NOT NULL,
  hour       integer NOT NULL CHECK (hour BETWEEN 0 AND 23),
  rate       integer NOT NULL,
  UNIQUE (booking_id, court_id, hour)
);

-- Add-ons with the unit price quoted at submission.
CREATE TABLE IF NOT EXISTS booking_items (
  id           serial PRIMARY KEY,
  booking_id   integer NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  equipment_id integer NOT NULL REFERENCES equipment(id),
  name         text NOT NULL,
  qty          integer NOT NULL CHECK (qty > 0),
  unit_price   integer NOT NULL,
  line_total   integer NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id          serial PRIMARY KEY,
  type        text NOT NULL CHECK (type IN ('open_play','clinic','private_lesson')),
  title       text NOT NULL,
  description text NOT NULL DEFAULT '',
  court_id    integer NOT NULL REFERENCES courts(id),
  date        date NOT NULL,
  start_hour  integer NOT NULL CHECK (start_hour BETWEEN 0 AND 23),
  end_hour    integer NOT NULL CHECK (end_hour BETWEEN 1 AND 24),
  skill_level text NOT NULL CHECK (skill_level IN ('Beginner','Intermediate','Advanced','All levels')),
  fee         integer NOT NULL CHECK (fee >= 0),
  capacity    integer NOT NULL CHECK (capacity > 0),
  coach       text NOT NULL DEFAULT '',
  status      text NOT NULL DEFAULT 'published' CHECK (status IN ('published','cancelled')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (end_hour > start_hour)
);
CREATE INDEX IF NOT EXISTS idx_sessions_date ON sessions(date, status);

CREATE TABLE IF NOT EXISTS registrations (
  id          serial PRIMARY KEY,
  reference   text NOT NULL UNIQUE,
  session_id  integer NOT NULL REFERENCES sessions(id),
  player_name text NOT NULL,
  mobile      text NOT NULL,
  -- pending/confirmed/checked_in use capacity; waitlisted does not; declined/released are closed.
  status      text NOT NULL CHECK (status IN ('pending','confirmed','checked_in','waitlisted','declined','released')),
  fee         integer NOT NULL,  -- fee quoted at request time
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- One active registration per mobile number per session.
CREATE UNIQUE INDEX IF NOT EXISTS uq_active_registration
  ON registrations(session_id, mobile)
  WHERE status IN ('pending','confirmed','checked_in','waitlisted');

-- Capacity guard enforced by the database itself. Locking the session row
-- makes simultaneous requests for the last spot queue up, so the count each
-- one sees is always current: two people can never both take the last spot.
CREATE OR REPLACE FUNCTION enforce_session_capacity() RETURNS trigger AS $$
DECLARE cap integer; used integer;
BEGIN
  IF NEW.status NOT IN ('pending','confirmed','checked_in') THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IN ('pending','confirmed','checked_in') THEN RETURN NEW; END IF;
  SELECT capacity INTO cap FROM sessions WHERE id = NEW.session_id FOR UPDATE;
  SELECT count(*) INTO used FROM registrations
   WHERE session_id = NEW.session_id AND status IN ('pending','confirmed','checked_in') AND id <> NEW.id;
  IF used >= cap THEN RAISE EXCEPTION 'SESSION_FULL' USING ERRCODE = 'P0001'; END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_registration_capacity ON registrations;
CREATE TRIGGER trg_registration_capacity
  BEFORE INSERT OR UPDATE OF status ON registrations
  FOR EACH ROW EXECUTE FUNCTION enforce_session_capacity();

CREATE TABLE IF NOT EXISTS blocks (
  id         serial PRIMARY KEY,
  court_id   integer NOT NULL REFERENCES courts(id),
  date       date NOT NULL,
  start_hour integer NOT NULL CHECK (start_hour BETWEEN 0 AND 23),
  end_hour   integer NOT NULL CHECK (end_hour BETWEEN 1 AND 24),
  reason     text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_hour > start_hour)
);

-- The single source of truth for "who holds this court hour".
-- Pending/confirmed bookings, published sessions and staff blocks all insert
-- one row per hour. The primary key makes double-booking impossible at the
-- database level, across every flow. Releasing a booking deletes its rows.
CREATE TABLE IF NOT EXISTS slot_claims (
  court_id    integer NOT NULL REFERENCES courts(id),
  date        date NOT NULL,
  hour        integer NOT NULL CHECK (hour BETWEEN 0 AND 23),
  source_type text NOT NULL CHECK (source_type IN ('booking','session','block')),
  source_id   integer NOT NULL,
  PRIMARY KEY (court_id, date, hour)
);
CREATE INDEX IF NOT EXISTS idx_claims_source ON slot_claims(source_type, source_id);

-- Equipment stock guard: units held by active bookings on the same day may
-- not exceed stock. Locking the equipment row serialises concurrent requests.
CREATE OR REPLACE FUNCTION enforce_equipment_stock() RETURNS trigger AS $$
DECLARE cap integer; held integer; d date;
BEGIN
  SELECT stock INTO cap FROM equipment WHERE id = NEW.equipment_id FOR UPDATE;
  SELECT date INTO d FROM bookings WHERE id = NEW.booking_id;
  SELECT coalesce(sum(bi.qty), 0) INTO held
    FROM booking_items bi JOIN bookings b ON b.id = bi.booking_id
   WHERE bi.equipment_id = NEW.equipment_id AND b.status IN ('pending','confirmed') AND b.date = d;
  IF held + NEW.qty > cap THEN RAISE EXCEPTION 'OUT_OF_STOCK' USING ERRCODE = 'P0001'; END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_equipment_stock ON booking_items;
CREATE TRIGGER trg_equipment_stock
  BEFORE INSERT ON booking_items
  FOR EACH ROW EXECUTE FUNCTION enforce_equipment_stock();

-- Reference numbers (MPC-1001, MPC-OP-2001, MPC-CO-2001).
CREATE SEQUENCE IF NOT EXISTS booking_ref_seq START 1001;
CREATE SEQUENCE IF NOT EXISTS session_op_ref_seq START 2001;
CREATE SEQUENCE IF NOT EXISTS session_co_ref_seq START 2001;

CREATE TABLE IF NOT EXISTS staff_users (
  id            serial PRIMARY KEY,
  email         text NOT NULL UNIQUE,
  name          text NOT NULL,
  password_hash text NOT NULL
);

CREATE TABLE IF NOT EXISTS staff_sessions (
  token_hash text PRIMARY KEY,
  user_id    integer NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
  expires_at bigint NOT NULL
);

-- Request counters for rate limiting (shared by all serverless instances).
CREATE TABLE IF NOT EXISTS rate_hits (
  bucket   text PRIMARY KEY,
  reset_at bigint NOT NULL,
  count    integer NOT NULL
);

-- Supabase exposes tables in the public schema through its auto-generated
-- REST API. This app only talks to the database through its own server, so
-- turn on Row Level Security with no policies: the REST API sees nothing.
ALTER TABLE venue          ENABLE ROW LEVEL SECURITY;
ALTER TABLE courts         ENABLE ROW LEVEL SECURITY;
ALTER TABLE equipment      ENABLE ROW LEVEL SECURITY;
ALTER TABLE bookings       ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_slots  ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_items  ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions       ENABLE ROW LEVEL SECURITY;
ALTER TABLE registrations  ENABLE ROW LEVEL SECURITY;
ALTER TABLE blocks         ENABLE ROW LEVEL SECURITY;
ALTER TABLE slot_claims    ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_users    ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE rate_hits      ENABLE ROW LEVEL SECURITY;

-- Belt and braces on Supabase: take every privilege away from the roles its
-- public REST API uses, so even a future table without RLS stays private.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM %I', r);
    END IF;
  END LOOP;
END $$;
