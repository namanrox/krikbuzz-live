import pg from 'pg';
import { readFile } from 'node:fs/promises';
import { config } from './config.js';

// BIGINT (seq, ids) as JS numbers; our values stay far below 2^53.
pg.types.setTypeParser(20, (v) => Number(v));

export function pgOptions() {
  return {
    connectionString: config.databaseUrl,
    ssl: config.databaseSsl ? { rejectUnauthorized: false } : undefined,
  };
}

export const pool = new pg.Pool({ ...pgOptions(), max: config.dbPoolSize });
pool.on('error', (err) => console.error('[db] idle client error:', err.message));

const MIGRATION_LOCK = 4_242_001;

export async function migrate() {
  const sql = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK]);
    await client.query(sql);
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK]).catch(() => {});
    client.release();
  }
}

export async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
