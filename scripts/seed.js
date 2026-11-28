// `npm run seed`: wipe the database file and load fresh demo data.
import 'dotenv/config';
import fs from 'node:fs';
import { openDb } from '../server/db/index.js';
import { seed } from '../server/db/seed.js';

const file = process.env.DATABASE_FILE || 'data/pickleball.db';
for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
const db = openDb(file);
seed(db);
db.close();
