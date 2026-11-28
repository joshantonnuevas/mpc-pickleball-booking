// `npm run seed`: wipe the app's tables and load fresh demo data into the
// database in DATABASE_URL (your local Postgres or Supabase).
import 'dotenv/config';
import crypto from 'node:crypto';
import { openDb, migrate } from '../server/db/index.js';
import { seed, resetDatabase } from '../server/db/seed.js';
import { ensureStaffUser } from '../server/auth.js';

if (!process.env.STAFF_PASSWORD) {
  process.env.STAFF_EMAIL ||= 'staff@mactanpickleball.test';
  process.env.STAFF_PASSWORD = crypto.randomBytes(9).toString('base64url');
  console.log(`\n  No STAFF_PASSWORD set. Generated one for this database:\n    email:    ${process.env.STAFF_EMAIL}\n    password: ${process.env.STAFF_PASSWORD}\n`);
}
const db = openDb();
await resetDatabase(db);
await migrate(db);
await seed(db);
await ensureStaffUser(db);
await db.close();
