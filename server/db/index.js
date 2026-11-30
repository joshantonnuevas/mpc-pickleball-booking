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
  let host = '';
  try { host = new URL(url).hostname; } catch { /* malformed; connect will report it */ }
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

/**
 * Tidy a pasted connection string: drop surrounding spaces or quotes, and
 * remove any ?sslmode=... (newer pg treats sslmode=require as "verify the
 * certificate", which Supabase's pooler certificate fails; SSL is set below).
 */
export function cleanDatabaseUrl(raw) {
  let url = String(raw || '').trim().replace(/^DATABASE_URL\s*=\s*/, '').replace(/^['"]|['"]$/g, '').trim();
  if (!url) return '';
  try {
    const u = new URL(url);
    u.searchParams.delete('sslmode');
    url = u.toString();
  } catch { /* leave as typed; the connection error will explain */ }
  return url;
}

export function openDb(rawUrl = process.env.DATABASE_URL) {
  const url = cleanDatabaseUrl(rawUrl);
  if (!url) {
    // Don't crash on import (Vercel would show a bare error page); fail each
    // query instead so /api/health can say what is missing.
    const fail = async () => { throw new Error('DATABASE_URL is not set. Add your Postgres/Supabase connection string (see docs/DEPLOY.md).'); };
    return { all: fail, one: fail, run: fail, tx: fail, close: async () => {} };
  }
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

/**
 * Explain a database failure in plain words (shown by /api/health). Only a
 * category and a hint are returned, never the connection string.
 */
export function describeDbError(err) {
  const msg = String(err?.message || err);
  const has = (re) => re.test(msg);
  if (has(/DATABASE_URL is not set/)) return { problem: 'DATABASE_URL_MISSING', hint: 'Add DATABASE_URL in Vercel → Settings → Environment Variables, then redeploy.' };
  if (err?.code === '28P01' || has(/password authentication failed/i)) return { problem: 'WRONG_PASSWORD', hint: 'The password inside DATABASE_URL is wrong. Make sure [YOUR-PASSWORD] (with the brackets) was replaced by your Supabase database password.' };
  if (has(/tenant or user not found/i)) return { problem: 'WRONG_USER_OR_PROJECT', hint: 'Copy the connection string again from Supabase → Connect → Transaction pooler. The user name must look like postgres.abcdefghijkl.' };
  if (err?.code === 'ENOTFOUND' || err?.code === 'EAI_AGAIN') return { problem: 'HOST_NOT_FOUND', hint: 'The address in DATABASE_URL does not exist. Copy it again from Supabase → Connect → Transaction pooler (it ends with pooler.supabase.com:6543/postgres).' };
  if (has(/invalid url|cannot read properties|URIError|getaddrinfo/i) || err?.code === 'ERR_INVALID_URL') return { problem: 'BAD_CONNECTION_STRING', hint: 'DATABASE_URL is not a valid connection string. If your password has symbols like @ # / ?, reset it in Supabase to letters and numbers only.' };
  if (err?.code === 'ETIMEDOUT' || err?.code === 'ECONNREFUSED' || has(/timeout/i)) return { problem: 'CANNOT_REACH_DATABASE', hint: 'Use the Transaction pooler string (port 6543), and check the Supabase project is not paused.' };
  if (has(/certificate|SSL|TLS/i)) return { problem: 'SSL', hint: 'SSL problem connecting to the database.' };
  return { problem: 'DATABASE_ERROR', hint: 'The database returned an error. Details are in Vercel → Logs.' };
}
