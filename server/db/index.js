// PostgreSQL access (Supabase in production, any Postgres locally).
import pg from 'pg';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA = fs.readFileSync(path.join(here, 'schema.sql'), 'utf8');

// Return DATE columns as 'YYYY-MM-DD' strings (no time-zone shifting) and
// COUNT/SUM bigints as numbers.
pg.types.setTypeParser(1082, (v) => v);
pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(1700, (v) => Number(v));

function sslFor(url) {
  if (process.env.PGSSL === 'disable') return false;
  const host = new URL(url).hostname;
  return ['localhost', '127.0.0.1', '::1'].includes(host) ? false : { rejectUnauthorized: false };
}

/** Small wrapper so services read naturally: db.all / db.one / db.run / db.tx. */
function wrap(runner) {
  // Without parameters, use the simple protocol so multi-statement SQL (the schema) works.
  const q = (sql, params = []) => (params.length ? runner.query(sql, params) : runner.query(sql));
  return {
    all: async (sql, params) => (await q(sql, params)).rows,
    one: async (sql, params) => (await q(sql, params)).rows[0],
    run: (sql, params) => q(sql, params),
  };
}

export function openDb(url = process.env.DATABASE_URL) {
  if (!url) throw new Error('DATABASE_URL is not set. Copy .env.example to .env and add your Postgres/Supabase connection string.');
  // Serverless functions keep few connections each; Supabase's pooler multiplexes them.
  const pool = new pg.Pool({ connectionString: url, ssl: sslFor(url), max: Number(process.env.PG_POOL_MAX || 3), idleTimeoutMillis: 10_000 });
  const db = wrap(pool);
  db.pool = pool;

  /**
   * Run fn(tx) in one transaction. Anything thrown rolls the whole thing back,
   * so a request is saved completely or not at all.
   */
  db.tx = async (fn) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(wrap(client));
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  };
  db.close = () => pool.end();
  return db;
}

/** Create/upgrade the schema. Idempotent; an advisory lock stops two cold starts racing. */
export async function migrate(db) {
  await db.tx(async (tx) => {
    await tx.run('SELECT pg_advisory_xact_lock(424242)');
    await tx.run(SCHEMA);
  });
}

/** Next reference number from a Postgres sequence. */
export async function nextRef(tx, sequence) {
  return (await tx.one(`SELECT nextval('${sequence}')::int AS n`)).n;
}

/** True when the error is Postgres' unique-violation on the given constraint. */
export const isUniqueViolation = (err, constraint) => err?.code === '23505' && (!constraint || err.constraint === constraint);
