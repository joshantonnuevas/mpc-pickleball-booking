# Design decisions

Notes for walking a reviewer through the approach. Each section says what was chosen, why, and what was traded away.

## 1. Stack: Express + SQLite + React (Vite)

- **Why:** the brief needs a real backend and database shared across browsers, plus a responsive UI. Express and React are widely known, so a reviewer can read the code without learning a framework. SQLite needs no database server: `npm install && npm run seed && npm start` is the whole setup.
- **Why not Next.js / Postgres:** both would work, but add setup (a DB server, migrations tooling) without making the booking rules any safer. The rules live in SQL constraints that port directly to Postgres if the app grows.
- **Built-in SQLite driver (`node:sqlite`):** an earlier version used better-sqlite3, which needs a C++ compiler on Windows when no prebuilt binary matches the Node version. Node's built-in driver removes that setup risk for reviewers. The trade-off is that it's still marked experimental in Node, so it prints a warning.
- **No ORM:** the important logic *is* SQL (constraints, triggers, transactions). Plain prepared statements keep it visible.

## 2. One table decides who holds a court hour

Private bookings, Open Play, coaching and staff blocks all compete for the same court time. Instead of checking four tables for overlaps in four places, every occupying thing writes rows into `slot_claims`, one per court hour, with `PRIMARY KEY (court_id, date, hour)`.

- Overlap checks become a single lookup, and the **database itself** refuses a double claim even if application code had a bug.
- "A slot ending exactly when another begins is allowed" falls out naturally: 9:00 and 10:00 are different keys.
- Releasing time (decline, cancel, cancel session, remove block) is just deleting that source's rows.
- Trade-off: whole-hour granularity. That matches the hourly slots in the brief and prototype. Half-hours would mean 30-minute claim rows, the same idea.

## 3. Race conditions are handled in the database, not in JavaScript

"Check then insert" is only safe if nothing can sneak in between. Every write runs in `BEGIN IMMEDIATE`, which takes SQLite's write lock up front, and the critical invariants are also enforced by constraints:

| Invariant | Enforced by |
|---|---|
| One holder per court hour | `slot_claims` primary key |
| Session capacity (pending + confirmed + checked-in ≤ capacity), including promotions | `BEFORE INSERT/UPDATE` triggers that `RAISE(ABORT, 'SESSION_FULL')` |
| Equipment stock per day | `BEFORE INSERT` trigger on `booking_items` |
| One active registration per mobile per session | partial unique index |

Constraint errors are translated into friendly 409 responses (`server/errors.js`). Proven by tests: 12 concurrent browsers for one slot, 8 for the last session spot, and two **separate server processes** on one database file (`tests/multiprocess.test.js`). Each time exactly one request wins.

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
- CSRF: state-changing API calls must be `application/json`, which a cross-site form can't send without a CORS preflight that the server never approves.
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
