// First-request setup, so a fresh Supabase database works with no manual steps:
// create the tables, load demo data if the database is empty, and create the
// staff account from the environment.
import { migrate } from './db/index.js';
import { seedIfEmpty } from './db/seed.js';
import { ensureStaffUser } from './auth.js';

export async function prepareDatabase(db, { log = console.log } = {}) {
  await migrate(db);
  if (process.env.SEED_DEMO_DATA !== 'false') await seedIfEmpty(db, { log });
  await ensureStaffUser(db);
}
