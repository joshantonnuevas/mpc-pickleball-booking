# Design decisions

Notes for walking a reviewer through the approach. Each section says what was chosen, why, and what was traded away.

## 1. Stack: Express + PostgreSQL (Supabase) + React (Vite), hosted on Vercel

- **Why:** the brief needs a real backend and database shared across browsers, plus a responsive UI. Express and React are widely known, so a reviewer can read the code without learning a framework.
- **Postgres on Supabase:** a managed Postgres with a free tier, so the live site has a real database without running a server. The app talks to it with plain SQL through `pg`, so it works with any Postgres (local, Supabase, Neon, RDS).
- **Vercel:** builds the React app into static files and runs the whole Express API as one serverless function (`api/index.js`). The same Express app also runs as a normal server with `npm start`, so local development and production use identical code.
- **History:** the first version used SQLite so reviewers could run it with no database server. Moving to a hosted database was needed to deploy: serverless functions have no persistent disk, so a database file would be lost between requests.
- **No ORM:** the important logic *is* SQL (constraints, triggers, transactions). Plain parameterised queries keep it visible.

## 2. One table decides who holds a court hour

Private bookings, Open Play, coaching and staff blocks all compete for the same court time. Instead of checking four tables for overlaps in four places, every occupying thing writes rows into `slot_claims`, one per court hour, with `PRIMARY KEY (court_id, date, hour)`.

- Overlap checks become a single lookup, and the **database itself** refuses a double claim even if application code had a bug.
- "A slot ending exactly when another begins is allowed" falls out naturally: 9:00 and 10:00 are different keys.
- Releasing time (decline, cancel, cancel session, remove block) is just deleting that source's rows.
- Trade-off: whole-hour granularity. That matches the hourly slots in the brief and prototype. Half-hours would mean 30-minute claim rows, the same idea.

## 3. Race conditions are handled in the database, not in JavaScript

"Check then insert" is only safe if nothing can sneak in between. On Vercel many copies of the API can run at the same moment, so a lock inside JavaScript would protect nothing. Every write runs in one Postgres transaction, and the critical invariants are enforced by the database itself:

| Invariant | Enforced by |
|---|---|
| One holder per court hour | `slot_claims` primary key |
| Session capacity (pending + confirmed + checked-in ≤ capacity), including promotions | `BEFORE INSERT/UPDATE` trigger that locks the session row (`FOR UPDATE`), counts, and raises `SESSION_FULL` |
| Equipment stock per day | `BEFORE INSERT` trigger on `booking_items` that locks the equipment row and raises `OUT_OF_STOCK` |
| One active registration per mobile per session | partial unique index |

Constraint errors are translated into friendly 409 responses (`server/errors.js`). Proven by tests: 12 concurrent browsers for one slot, 8 for the last session spot, and two **separate server processes** on one database (`tests/multiprocess.test.js`). Each time exactly one request wins.

## 4. Quotes are frozen; prices are re-checked at submission

- The browser shows prices from the availability response and sends back the rate it showed for every hour and the price of every extra.
- The server re-prices from current settings inside the transaction. If anything differs it returns `PRICE_CHANGED` with the new quote and saves nothing; the UI shows "the updated total is ₱X (you saw ₱Y)" and the player resubmits.
- On save, each `booking_slots.rate` and `booking_items.unit_price` is stored, so a later rate change never rewrites a submitted quote. Reports also use these stored prices.

## 5. All-or-nothing requests with actionable errors

The quote builder collects *every* problem (closed hour, taken hour, past hour, not enough stock) rather than failing on the first. If there are any, the transaction throws and nothing is written. The player sees each problem, the affected hours are outlined in red, and a "Remove unavailable items" button fixes the selection in one click.

## 6. Privacy and access

- Status lookup requires reference **and** mobile, and both failure cases return the identical message, so the endpoint can't confirm whether a reference exists. It is also rate-limited.
- The public availability API returns statuses only (Available, Pending, Booked…), never names.
- Staff auth: bcrypt password hash; a random 256-bit token in an `HttpOnly`, `SameSite=Lax` cookie (Secure in production); only the token's SHA-256 is stored. Every `/api/staff/*` route goes through `requireStaff` on the server, so hiding the UI is not the protection.
- CSRF: state-changing API calls must be `application/json`, which a cross-site form can't send without a CORS preflight that the server never approves, and a browser `Origin` from another site is refused.
- Rate limits live in the database (`rate_hits`), so they hold across every Vercel instance: staff sign-in 10 tries per 15 minutes per device **and** per email, status lookup 30 per 10 minutes, new requests 15 per hour per device (so one person can't fill every court with fake pending requests).
- Security headers on every page and API response (Content-Security-Policy with no inline scripts, `frame-ancestors 'none'` against clickjacking, HSTS, nosniff); staff and sign-in responses are `Cache-Control: no-store`.
- SQL: every value goes through `$1` parameters; nothing a user types is pasted into SQL. React escapes everything it renders. The CSV export neutralises cells starting with `= + - @` so a player's name can't run as a spreadsheet formula.
- Staff password: the account comes from `STAFF_EMAIL` / `STAFF_PASSWORD`. Changing `STAFF_PASSWORD` in Vercel and redeploying replaces the password and signs out every staff session.
- Supabase: Row Level Security on every table with no policies, and all privileges revoked from Supabase's `anon` / `authenticated` roles, so the public REST API key can't read or change anything.
- `npm audit`: 0 known vulnerabilities (30 Nov 2026).
- Secrets stay out of git: `.env`, the database and build output are ignored. If no staff password is configured, seeding generates one and prints it once.

## 7. Configurable venue

Venue name, initials (also the reference prefix), location, contact, booking instructions, which sections are shown, court hours and rates, and equipment are all rows read at runtime. Nothing about Mactan Pickleball Club is hard-coded outside the seed file, so another operator can reuse the app by changing settings.

## 8. UX choices and where they differ from the prototype

Kept from the prototype: header with Player/Staff switch, hero, the Book a court / Open Play / Coaching tabs with "Check booking status", the 3-step booking layout with a sticky review panel, card-based sessions with inline request forms, the staff Calendar / Sessions / Court settings / Reports tabs, the grid calendar with a pending banner, the request drawer, and the Add booking / Block time dialogs.

Improvements (documented as allowed by the brief):

1. **Five legend states instead of two.** The prototype legend only shows Available/Unavailable; the brief asks to distinguish available, selected, pending, booked and closed. Each state has its own text, icon and pattern so it works without colour (also "Past").
2. **Date-change dialog.** The brief asks to make clear what happens to selections when the date changes. A dialog explains that a request covers one date and offers "Switch date and clear" or "Keep [date]".
3. **Phone summary bar.** On narrow screens a sticky "2 hours · ₱900 · Review" bar jumps to the review form, so players don't lose track of their total while scrolling 24 slots.
4. **Full-session flow.** If a session fills while a player is filling in the form, the server refuses the spot and the card switches to "Join waitlist" with an explanation, rather than silently waitlisting.
5. **Agenda view** merges consecutive hours of one booking or session into a single row, which is easier to scan on a phone than the grid.
6. **Reports** label the money figure "Quoted value · confirmed bookings … Quoted prices, not payments received" as the brief requires. The prototype's payments/outstanding cards were left out because live payment is out of scope.
7. **Equipment.** The prototype lists hourly items (training kit, ball machine per hour). To keep the rules simple and testable, every extra is charged per booking with a per-day stock. The ball machine is seeded as ₱300 per booking with 1 unit.
8. **Reference format.** Court requests use `MPC-1001`; Open Play `MPC-OP-2001`; coaching `MPC-CO-…` so staff can tell them apart at a glance. The prefix follows the venue initials setting.

## 9. What I would do next

- Auto-expire pending requests after N hours, and SMS/email notifications when status changes.
- Staff roles (owner vs front desk) and an audit log of who confirmed or cancelled what.
- Rescheduling a confirmed booking (atomic: claim new hours, release old ones).
- Move to Postgres with an exclusion constraint on `tstzrange` if bookings need minute-level times or multiple venues.

## Deployment notes (Vercel + Supabase)

- **Connection string:** use Supabase's *Transaction pooler* (port 6543). Serverless functions open many short-lived connections, and the pooler shares a small number of real connections between them. The app keeps at most 3 connections per instance (`PG_POOL_MAX`).
- **Schema setup without a terminal:** the first API request runs `server/setup.js`: it creates missing tables (inside a Postgres advisory lock so two cold starts can't race), seeds demo data if the venue is empty, and adds the staff user from `STAFF_EMAIL` / `STAFF_PASSWORD`. The schema can also be pasted into Supabase's SQL Editor.
- **Supabase's public API is closed off:** Row Level Security is turned on for every table with no policies, so Supabase's auto-generated REST API (reachable with the public "anon" key) can read or write nothing. Only the server, connecting with the database password, can.
- **Secrets:** the database URL and staff password live only in Vercel's Environment Variables and in a local, git-ignored `.env`.
