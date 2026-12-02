import { readdirSync, readFileSync } from 'node:fs';
import pg from 'pg';
import { loadEnv, requireEnv } from './src/index.ts';

loadEnv(new URL('./.env', import.meta.url));
const url = requireEnv('MIGRATE_DATABASE_URL');
if (url.includes('CLAVE_LOCAL')) throw new Error('Pon la clave de postgres en packages/db/.env');

async function ensureDatabase(): Promise<void> {
  const target = new URL(url);
  const name = decodeURIComponent(target.pathname.slice(1));
  target.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: target.toString() });
  await admin.connect();
  try {
    const found = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (found.rowCount === 0) await admin.query(`CREATE DATABASE ${admin.escapeIdentifier(name)}`);
  } finally {
    await admin.end();
  }
}

await ensureDatabase();
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await client.query('CREATE TABLE IF NOT EXISTS _schema_migrations (filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ DEFAULT now())');
  const dir = new URL('./migrations/', import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    const done = await client.query('SELECT 1 FROM _schema_migrations WHERE filename = $1', [file]);
    if (done.rowCount) continue;
    await client.query('BEGIN');
    try {
      await client.query(readFileSync(new URL(file, dir), 'utf8'));
      await client.query('INSERT INTO _schema_migrations (filename) VALUES ($1)', [file]);
      await client.query('COMMIT');
      console.log('aplicada', file);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  }
  console.log('base de datos al día');
} finally {
  await client.end();
}
