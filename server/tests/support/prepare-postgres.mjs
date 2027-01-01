import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Pool } from 'pg';

async function installUuidExtension(pool) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('luku-test-uuid-ossp'))");
    await client.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function createTestDatabase() {
  if (!process.env.TEST_DATABASE_URL) throw new Error('Set TEST_DATABASE_URL to a disposable PostgreSQL database.');
  const url = new URL(process.env.TEST_DATABASE_URL);
  const schema = `test_${randomUUID().replaceAll('-', '')}`;
  const searchPath = `-c search_path=${schema},public`;
  Object.assign(process.env, {
    DB_HOST: url.hostname,
    DB_PORT: url.port || '5432',
    DB_NAME: decodeURIComponent(url.pathname.slice(1)),
    DB_USER: decodeURIComponent(url.username),
    DB_PASSWORD: decodeURIComponent(url.password),
    PGOPTIONS: searchPath,
    JWT_SECRET: randomUUID(),
  });
  const pool = new Pool({ connectionString: url.href, options: searchPath });

  async function close() {
    try {
      await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    } finally {
      await pool.end();
    }
  }

  try {
    await installUuidExtension(pool);
    await pool.query(`CREATE SCHEMA ${schema}`);
    for (const file of [
      '20250916033227_raspy_limit.sql',
      '20260519040211_make_shift.sql',
      '20260519040404_haga_big.sql',
      '20260821130000_membership_plans.sql',
    ]) {
      await pool.query(readFileSync(new URL(`../../../database/init/${file}`, import.meta.url), 'utf8'));
    }
    return { pool, close };
  } catch (error) {
    await close();
    throw error;
  }
}
