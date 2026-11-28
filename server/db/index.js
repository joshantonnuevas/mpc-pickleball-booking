// Node's built-in SQLite driver: no native add-on to compile, so `npm install`
// works on Windows/macOS/Linux without build tools (Node 22.13+).
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Open (and migrate) the SQLite database. */
export function openDb(file = process.env.DATABASE_FILE || 'data/pickleball.db') {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout = 5000'); // wait for the write lock instead of failing
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL'); // readers don't block the writer
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(fs.readFileSync(path.join(here, 'schema.sql'), 'utf8'));
  return db;
}

/**
 * Run fn inside BEGIN IMMEDIATE: the write lock is taken up front, so the
 * "check availability, then insert" sequence can never interleave with another
 * request (even from another process). Any throw rolls everything back.
 */
export function writeTx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** Next number for a named sequence (e.g. booking references). */
export function nextCounter(db, name, start) {
  db.prepare('INSERT OR IGNORE INTO counters(name, value) VALUES (?, ?)').run(name, start - 1);
  return db.prepare('UPDATE counters SET value = value + 1 WHERE name = ? RETURNING value').get(name).value;
}
