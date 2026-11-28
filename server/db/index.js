import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Open (and migrate) the SQLite database. */
export function openDb(file = process.env.DATABASE_FILE || 'data/pickleball.db') {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL'); // readers don't block the writer
  db.pragma('busy_timeout = 5000'); // wait for the write lock instead of failing
  db.pragma('foreign_keys = ON');
  db.exec(fs.readFileSync(path.join(here, 'schema.sql'), 'utf8'));
  return db;
}

/**
 * Run fn inside BEGIN IMMEDIATE: the write lock is taken up front, so the
 * "check availability, then insert" sequence can never interleave with another
 * request (even from another process). Any throw rolls everything back.
 */
export function writeTx(db, fn) {
  return db.transaction(fn).immediate();
}

/** Next number for a named sequence (e.g. booking references). */
export function nextCounter(db, name, start) {
  db.prepare('INSERT OR IGNORE INTO counters(name, value) VALUES (?, ?)').run(name, start - 1);
  return db.prepare('UPDATE counters SET value = value + 1 WHERE name = ? RETURNING value').get(name).value;
}
