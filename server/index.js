import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db/index.js';
import { createApp } from './app.js';
import { seedIfEmpty } from './db/seed.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const db = openDb();
seedIfEmpty(db);

const app = createApp(db, { staticDir: path.join(root, 'dist') });
const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`Pickleball booking API on http://localhost:${port}`));
