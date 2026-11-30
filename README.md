# Mactan Pickleball Club: court booking

A web app for a pickleball venue. **Players** book court time, join Open Play or book coaching from their phone. **Staff** review requests, run sessions, block courts, change settings and see daily reports.

- **Stack:** Node.js 20+, Express 5, PostgreSQL (Supabase), React 19 + Vite, deployed on Vercel
- **Venue:** 4 courts, Cebu time (Asia/Manila), Philippine pesos
- More detail: [Design decisions](docs/DESIGN.md) · [Test results](docs/TESTING.md) · [Deploy guide](docs/DEPLOY.md)

## Setup and run

You need Node.js 20 or newer and a Postgres database (a free Supabase project works).

```bash
npm install
cp .env.example .env     # fill in DATABASE_URL, STAFF_EMAIL and STAFF_PASSWORD
npm run seed             # creates the tables and loads sample data
npm run build
npm start                # http://localhost:3000
```

Run `npm run dev` for hot reload at http://localhost:5173.

**Sample data:** `npm run seed` loads demo courts, rates, sessions and requests for tomorrow and the day after. On a new database the app also loads it automatically on first visit.

**Staff sign-in:** open **Staff** at the top right and sign in with the `STAFF_EMAIL` and `STAFF_PASSWORD` you set in `.env` (or in Vercel's environment variables). No credentials are stored in this repository.

**Tests:** `TEST_DATABASE_URL=<empty test database> npm test` for the API tests, and `npm run e2e` for the browser tests while the app is running.

## Data model

| Table | Holds |
|---|---|
| `venue`, `courts`, `equipment` | Venue profile, court hours and rates, rental gear and stock |
| `bookings`, `booking_slots`, `booking_items` | Court requests, with the price of each hour and item saved at submission |
| `sessions`, `registrations` | Open Play, clinics and private lessons, and who signed up |
| `blocks` | Staff-blocked court time |
| `slot_claims` | One row per court hour in use; the database refuses a second claim on the same hour |
| `staff_users`, `staff_sessions` | Staff accounts and sign-ins |

## Booking rules (assumptions)

- All times are Cebu time, in one-hour slots. Back-to-back bookings are fine.
- Weekend rates apply on Saturday and Sunday. The price shown at submission is saved and never changes later.
- One request covers one date, but can include several courts and hours.
- Bookings, sessions and staff blocks share the same court time, so they can never overlap.
- A request is saved completely or not at all. If any hour or item was taken, nothing is saved and the player sees what to change.
- Sessions have a capacity. When full, players can join a waitlist, and staff can promote them once a spot opens.
- Checking a booking needs both the reference and the mobile number.

## Completed features

**Player:** book one or more courts and hours, add rental gear, see the total, submit and get a reference; Open Play and Coaching with filters and a waitlist; check booking status; works on phones.

**Staff:** calendar and agenda by court; confirm, decline or cancel requests; add walk-in bookings; block time; create and manage sessions and rosters; edit venue, court hours, rates and equipment; daily reports.

## Optional additions

- CSV export of daily records
- Cancel a session or remove a block
- "Next day with sessions" hint when a day is empty
- Last booking reference remembered on the device
- Previous / Today / Next day buttons for staff

## Known limitations

- Whole-hour slots only, and one date per request.
- No online payments, SMS/email notifications or player accounts.
- Pending requests hold their hours until staff act on them.
- One staff role; courts can be edited but not added from the app.
