# Mactan Pickleball Club: court booking system

A web app for a pickleball venue. **Players** request private court time, join Open Play, or book coaching from their phones. **Staff** review requests, manage sessions and rosters, block courts, configure the venue, and see daily reports.

Built for the Software Development Intern activity. Layout and navigation follow the provided prototype (Player and Staff views).

- Stack: **Node.js 20 or newer, Express 5, PostgreSQL (Supabase in production), React 19 + Vite**
- Hosting: the React app and the API both deploy to **Vercel** (the API runs as one serverless function); the database is **Supabase** Postgres. Step-by-step guide: [`docs/DEPLOY.md`](docs/DEPLOY.md)
- Demo data: Mactan Pickleball Club, 4 courts, Cebu time (Asia/Manila, UTC+8), Philippine pesos
- Design decisions and trade-offs: [`docs/DESIGN.md`](docs/DESIGN.md)
- What was tested and the results: [`docs/TESTING.md`](docs/TESTING.md)

---

## 1. Setup and run

**Live site:** deploy with Vercel + Supabase by following [`docs/DEPLOY.md`](docs/DEPLOY.md). No terminal is needed for that.

**Run it on your own computer:** you need Node.js **20 or newer** and a Postgres database. The easiest database is a free Supabase project (copy its connection string, see DEPLOY.md step 1). A local Postgres works too.

```bash
npm install
cp .env.example .env          # set DATABASE_URL and STAFF_PASSWORD
npm run seed                  # creates the tables and loads demo data (wipes existing data)
npm run build                 # builds the React app into dist/
npm start                     # http://localhost:3000
```

Development with hot reload (API on :3000, Vite on :5173 with a proxy):

```bash
npm run dev                   # open http://localhost:5173
```

You don't have to run `npm run seed`: on the first request the server creates any missing tables (`server/db/schema.sql`, safe to run repeatedly) and loads the demo data if the database is empty. Set `SEED_DEMO_DATA=false` to start with an empty venue instead.

### Sign in as staff

Open **Staff** in the top-right switch (or `/staff`) and sign in with the `STAFF_EMAIL` / `STAFF_PASSWORD` from your `.env`. If `STAFF_PASSWORD` was empty, `npm run seed` prints a generated password once. On Vercel these come from the project's Environment Variables. Credentials never live in source control: `.env` is git-ignored, and the database stores only a bcrypt hash of the password and SHA-256 hashes of session tokens.

### Demo data (dates are relative to "today" in Cebu)

| Day | What is seeded |
|---|---|
| Tomorrow | Requests MPC-1001 (confirmed, Carlo Reyes, Court 1 8 AM), MPC-1002–1004 (pending, Court 2). Beginner Open Play (6/8), Intermediate Rally Night (3/8), Advanced Challenge Court (**4/4, full**), Beginner Clinic with Coach Ana, Private lesson with Coach Marco (1 place) |
| Day after | Sunrise Open Play, Intermediate Ladder (full), Court 4 blocked 12–2 PM for maintenance |

Courts: Court 1 ₱400/₱400, Court 2 ₱400/₱500, Court 3 ₱450/₱550, Court 4 ₱400/₱450 (weekday/weekend), all open 24 hours. Extras: rental paddle ₱80 (6/day), ball pack ₱150 (12/day), ball machine ₱300 (1/day).

To check a seeded request as a player: reference `MPC-1001`, mobile `09171230001`.

### Tests

```bash
TEST_DATABASE_URL=postgres://... npm test   # 20 API/integration tests, incl. a two-process race on one database
npm start & npm run e2e       # 11 browser scenarios (needs Playwright + Chromium); screenshots go to recordings/
RECORD=1 npm run e2e          # same, plus .webm screen recordings
```

`TEST_DATABASE_URL` must point to a throwaway database: the tests wipe and reseed it. Run `npm run seed` before `npm run e2e` so it starts from the demo data.

---

## 2. Data model

```
venue (1 row)        name, initials, location, contact, instructions, show_open_play, show_coaching
courts               name, mode(open24|custom|closed), open_hour, close_hour, weekday_rate, weekend_rate
equipment            name, unit, price, stock (per day), enabled

bookings             reference, player_name, mobile, date, status(pending|confirmed|declined|cancelled),
                     source(online|walk_in|phone|messenger), court_total, equipment_total, total
  booking_slots      court_id, date, hour, rate      ← rate frozen at submission
  booking_items      equipment_id, name, qty, unit_price, line_total   ← price frozen at submission

sessions             type(open_play|clinic|private_lesson), title, court_id, date, start_hour, end_hour,
                     skill_level, fee, capacity, coach, status(published|cancelled)
  registrations      reference, session_id, player_name, mobile, fee,
                     status(pending|confirmed|checked_in|waitlisted|declined|released)

blocks               court_id, date, start_hour, end_hour, reason

slot_claims          PRIMARY KEY (court_id, date, hour), source_type(booking|session|block), source_id
staff_users / staff_sessions        reference numbers come from Postgres sequences
```

`slot_claims` is the heart of the booking rules. Every pending or confirmed booking, published session and staff block writes one row per court hour it occupies. The primary key makes it **impossible at the database level** for two things to hold the same court hour. Declining or cancelling deletes the rows, which reopens the hours. Full schema with comments: [`server/db/schema.sql`](server/db/schema.sql).

---

## 3. Booking rules and assumptions

- **Time.** All times are Cebu local. Asia/Manila has no daylight saving, so dates are stored as `YYYY-MM-DD` and times as whole hours (0–23). Slots are one hour. Sessions and blocks also start and end on the hour.
- **Day periods.** Overnight 12–6 AM, Morning 6 AM–12 PM, Afternoon 12–6 PM, Evening 6 PM–12 AM.
- **Past slots.** An hour that has already started in Cebu cannot be booked (checked in the browser and on the server).
- **Operating hours.** Each court is Open 24 hours, Custom hours, or Closed. Custom hours can cross midnight (for example 6 AM–2 AM means 6 AM–midnight and midnight–2 AM on the same calendar date).
- **Rates.** Saturday and Sunday use the weekend rate. Rates are read from settings at quote time and frozen on each saved slot, so later rate changes never alter a submitted quote.
- **One request = one date.** A player can select many hours across many courts, but on one date. Changing the date with hours selected asks first and then clears them (explained in the dialog).
- **Shared availability.** Pending and confirmed bookings, published sessions and staff blocks all occupy court time. Overlaps across any of these are rejected (including overlapping sessions and duplicate manual bookings). Back-to-back is fine: 9–10 and 10–11 don't overlap.
- **All-or-nothing submission.** On submit the server re-checks every hour, the equipment stock and every price inside one write transaction. If any hour or item is unavailable, nothing is saved and the player is told exactly which items to fix (with a one-click "Remove unavailable items"). If any price differs from what the player saw, nothing is saved and the updated total is shown for review.
- **Concurrency.** Writes run in Postgres transactions that lock the rows they depend on (see `server/db/index.js`), and the database enforces the rules itself: the `slot_claims` primary key for court hours, a trigger for session capacity, a trigger for equipment stock, and a partial unique index for one active registration per mobile per session. Tested with 12 simultaneous browsers and with two separate server processes on one database: exactly one wins. This matters on Vercel, where many serverless instances run at once.
- **Equipment stock** is per day: units held by pending and confirmed bookings on the same date count against it.
- **Session capacity.** Pending, confirmed and checked-in registrations use capacity; waitlisted ones don't. If a player asks for a spot and the session filled up meanwhile, they are offered the waitlist instead of being queued silently. Promotion is blocked (in the UI and by the database) until a spot is free. A private lesson always has capacity 1.
- **Status lookup** needs both the reference and the mobile number. A wrong value on either returns the same generic "not found", so references can't be probed. Mobile numbers are normalised, so `+63 917…`, `63917…` and `0917…` all match.
- **Staff manual bookings** are saved as confirmed and follow the same overlap and operating-hours rules.

---

## 4. Completed features

**Player**
- Book a court: date picker with weekday/weekend indicator, court tabs with live rate and a selected-hours badge, hourly slots grouped into four periods, clear states for Available / Selected / Pending / Booked / Closed / Past (text + icon + colour, never colour alone)
- Multi-court, multi-hour selection kept across court switches; remove any hour from the review
- Review panel: per-court lines with hourly rate and subtotal, equipment steppers capped at stock, court/extras subtotals, grand total in ₱
- Submit with name and Philippine mobile, one reference, Pending status and explanation; conflict and price-change handling as above
- Open Play: filter by date and skill level, court, time, level, fee, spots remaining, request a spot or join the waitlist
- Coaching: Beginner Clinic and Private Lesson with coach, court, time, price, places left; same request and lookup flow
- Check booking status (court, Open Play and coaching references) including waitlist position
- Phone-friendly: one-column layout, sticky summary bar with a Review button, 44px touch targets, no horizontal scrolling; visible focus rings, labelled controls, focus-trapped dialogs; empty, loading and error states throughout (for example "No sessions on Sat… See Sun, Nov 29")

**Staff** (server-side session check on every staff route)
- Calendar: grid by court and hour (with "Jump to" time) and an agenda view; pending-requests banner and list across all dates; click an empty cell to add a booking there
- Booking drawer: per-court lines with frozen rates, extras, total; Confirm whole request, Decline request, Cancel booking (with a confirmation step)
- Add booking (walk-in / phone / Messenger, saved confirmed), Block time (maintenance, event, etc.) and remove a block
- Sessions: create Open Play, Clinic or Private lesson; roster with statuses; confirm, decline, check in, free a spot, promote from waitlist; cancel a session (releases court time and registrations)
- Court settings: venue profile (name, initials, location, contact, instructions, show/hide Open Play and Coaching), per-court Open 24 / Custom hours / Closed, weekday/weekend rates, equipment price/stock/availability. Everything the player app shows comes from these saved settings.
- Reports for a date: booking counts by status, registrations by status, confirmed court-hours by court, **quoted value of confirmed bookings** (clearly labelled as quoted, not payments), daily records list

## 5. Optional additions

| Addition | Who benefits | How to try it |
|---|---|---|
| CSV export of daily records | Staff / owner doing bookkeeping | Staff → Reports → Export CSV |
| Cancel a session | Staff when a coach is sick or weather hits | Staff → Sessions → Cancel session |
| Remove a block | Staff when maintenance finishes early | Calendar → click a Blocked cell → Remove block |
| "Next day with sessions" hint | Players landing on an empty day | Player → Open Play on today's date |
| Last reference remembered on the device | Players checking status later | Submit a request, reload, open Check booking status |
| Previous / Today / Next day buttons | Staff moving through the week | Staff date bar |

## 6. Known limitations

- Whole-hour granularity only (no 30-minute slots or sessions starting at :30).
- One request covers one date. Multi-day requests would need a date per selection.
- No payments, notifications (SMS/email) or player accounts; players identify with reference + mobile, per the brief.
- Pending requests hold their hours until staff act. There is no automatic expiry yet.
- Single staff role (no admin vs front-desk permissions). New staff users are added by re-seeding or SQL.
- Courts can be edited but not added or removed from the UI (four demo courts are seeded; the code supports any number).
- Rate limiting is in-memory per serverless instance, so on Vercel it is best-effort. A shared store (for example Upstash Redis) would make it strict. Staff sessions are stored in the database, so they work across instances.
- Supabase's free tier pauses a project after a week without traffic; open the Supabase dashboard to resume it.

## 7. Project layout

```
server/
  app.js               Express app, CSRF guard, error handling
  auth.js              staff sign-in (bcrypt, hashed session tokens, HttpOnly cookie)
  db/schema.sql        tables, constraints, triggers (Postgres, safe to re-run)
  db/index.js          connection pool and transactions (node-postgres)
  setup.js             creates tables, seeds and adds the staff user on first request
  db/seed.js           demo data
  services/            booking rules: availability, bookings, sessions, staffOps, venue
  routes/              public (player) and staff routers
api/index.js           Vercel serverless entry (wraps the Express app)
vercel.json            Vercel build and routing
client/src/
  player/              BookCourt, SessionList, StatusLookup
  staff/               Calendar, BookingDrawer, Sessions, Settings, Reports, modals
  components/ui.jsx    shared accessible building blocks
tests/                 node:test integration tests
scripts/               seed, browser walkthrough (e2e.cjs)
docs/                  DESIGN.md, TESTING.md, DEPLOY.md
```
