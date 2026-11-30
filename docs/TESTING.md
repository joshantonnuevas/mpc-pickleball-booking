# Test checklist and results

Run on 28 Nov 2026 against a freshly seeded PostgreSQL 16 database (the same engine Supabase runs).

- `npm test`: **25 / 25 passed** (API and database tests, `tests/`)
- `npm run e2e`: **11 / 11 passed** (real Chromium, desktop 1440px and iPhone 13 at 390px; screenshots in `recordings/`)

## Acceptance checks from the brief

| # | Check | How it was verified | Result |
|---|---|---|---|
| **Multi-court request** ||||
| 1 | Select hours on two courts, switch between them, selections kept | e2e: Court 1 10 AM, Court 2 11 AM, back to Court 1 and the hour is still selected | ✅ Pass |
| 2 | Add rental gear and verify the total | e2e: total = Court 1 rate + Court 2 rate + ₱80 paddle; API: brief's weekend example 400 + 500 + 80 = **₱980** | ✅ Pass |
| 3 | Submit one request under one reference, Pending | API + e2e: one `MPC-####`, status pending, both hours show Pending to other players | ✅ Pass |
| 4 | Confirm as staff, check the same reference as a player | e2e: staff confirms in the drawer; player lookup shows Confirmed | ✅ Pass |
| 5 | Change a rate; submitted quote stays the same | API + e2e: Court 1 rate set to ₱999, lookup total and per-hour rate unchanged | ✅ Pass |
| **Conflict handling** ||||
| 6 | Booking an occupied slot is rejected | API: request for a pending hour → 409 UNAVAILABLE; UI disables the slot | ✅ Pass |
| 7 | Two browsers submit the same free slot; only one claims it | e2e: two browser contexts; API: 12 concurrent clients → 1 × 201, 11 × 409; **two server processes on one database** → 1 winner of 20 | ✅ Pass |
| 8 | Multi-slot request with one conflict saves nothing | API + e2e: the free hour in the losing request is still Available afterwards | ✅ Pass |
| 9 | Cancel or decline reopens slots | API: decline and cancel both return hours to Available; e2e: decline via drawer | ✅ Pass |
| 10 | Price changed between viewing and submitting | API: stale rate → 409 PRICE_CHANGED with updated quote, nothing saved | ✅ Pass |
| 11 | Back-to-back bookings allowed | API: 1–2 PM and 2–3 PM on the same court both succeed | ✅ Pass |
| 12 | Equipment stock limit | API: 2 ball machines with stock 1 → rejected, nothing saved | ✅ Pass |
| **Open Play and coaching** ||||
| 13 | All three filters work (date, skill level, type tabs) | API + e2e: Beginner / Intermediate / Advanced each show only that level; empty date shows empty state | ✅ Pass |
| 14 | Fill a session; next player can join the waitlist | API: Beginner 6/8 → two more join → next gets SESSION_FULL then waitlists; e2e: full Advanced session → Join waitlist | ✅ Pass |
| 15 | Duplicate active registration (same mobile, same session) refused | API | ✅ Pass |
| 16 | Free a spot and promote one player | API + e2e: Promote disabled/refused while full; Free spot → Promote → Confirmed; player lookup shows Confirmed | ✅ Pass |
| 17 | Last spot can't be taken twice concurrently | API: 8 simultaneous requests for a 1-place clinic → exactly 1 succeeds; two server processes → 1 winner; a direct SQL insert into a full session is refused by the database (SESSION_FULL) | ✅ Pass |
| 18 | Book the last coaching place; private booking can't overlap it | API + e2e: private lesson booked, shows Full; Court 1 4 PM is Booked and a request for it is rejected | ✅ Pass |
| 19 | Overlapping sessions, duplicate manual bookings, blocks over booked time rejected | API + e2e | ✅ Pass |
| 20 | Closed courts and custom hours respected | API: custom 8 AM–8 PM closes 7 AM and 8 PM; Closed mode closes every hour | ✅ Pass |
| **Access and usability** ||||
| 21 | Invalid reference or mobile reveals no details | API + e2e: 404 with identical generic message for both cases, no names | ✅ Pass |
| 22 | Players cannot use staff actions | API + e2e: every `/api/staff/*` route returns 401 without a staff session; wrong password → 401 | ✅ Pass |
| 23 | Complete a booking on a phone-sized screen | e2e (iPhone 13, 390px): select, add ball pack, submit; page has no horizontal scroll | ✅ Pass |
| 24 | Refresh and the saved booking can still be found | e2e: reload, look up with `+63` mobile format → Pending | ✅ Pass |

## Manual review (screenshots)

| Area | Checked | Result |
|---|---|---|
| Layout vs prototype (player + staff, desktop) | Header switch, hero, tabs, 3-step booking, review panel, session cards, calendar grid, drawer, dialogs, settings, reports | ✅ Matches; deviations listed in DESIGN.md §8 |
| Phone layout (player + staff) | 2-column slots, sticky summary bar, stacked forms, calendar grid scrolls inside its card | ✅ (fixed: staff page overflow, roster and settings column widths) |
| Keyboard / focus | Visible focus ring, dialogs trap focus and close on Escape, slot buttons use `aria-pressed` | ✅ |
| Status without colour | Every slot and badge has a text label (and slots an icon) | ✅ |
| Empty / loading / error states | No sessions → next date suggestion; spinners; network/server errors with Try again | ✅ |

## Deployment check

The Vercel entry (`api/index.js`) was started against a brand-new empty database with three simultaneous first requests: all returned 200, the tables and demo data were created exactly once, and the staff user from the environment variables could sign in.

## Security checks (`tests/security.test.js`)

| Check | Result |
|---|---|
| Staff sign-in limit holds across two server instances on one database (10 wrong guesses, then 429, even for the right password) | ✅ Pass |
| Request from another site's `Origin` → 403; form-encoded write → 415; empty body → 401, not a crash | ✅ Pass |
| Security headers present; staff and sign-in responses `no-store` | ✅ Pass |
| CSV export neutralises a name like `=HYPERLINK(...)` | ✅ Pass |
| Changing `STAFF_PASSWORD` replaces the old password and signs out existing staff sessions | ✅ Pass |
| `npm audit` | 0 vulnerabilities |
