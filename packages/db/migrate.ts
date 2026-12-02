// pnpm db:migrate: crea la BD si falta y aplica las migraciones pendientes (CLAUDE.md §11 y §13).
// Usa el superusuario de packages/db/.env. Log estructurado; nunca imprime la URL (lleva la clave).
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import pg from 'pg';
import { MigrateError, runMigrations } from './src/migrations.ts';
import { loadEnv, requireEnv } from './src/index.ts';

const PASSWORD_PLACEHOLDER = 'CLAVE_LOCAL';
const MAINTENANCE_DB = '/postgres';
const migrationsDir = new URL('./migrations/', import.meta.url);
const runId = randomUUID();
const log = (level: 'info' | 'error', code: string, fields: Record<string, string | number> = {}) =>
  console.log(JSON.stringify({ at: new Date().toISOString(), runId, script: 'migrate', level, code, ...fields }));

function databaseUrl(): string {
  loadEnv(new URL('./.env', import.meta.url));
  const url = requireEnv('MIGRATE_DATABASE_URL');
  if (url.includes(PASSWORD_PLACEHOLDER)) throw new MigrateError('DB_PASSWORD_PLACEHOLDER', 'pon la clave de postgres en packages/db/.env');
  return url;
}

async function connect(connectionString: string): Promise<pg.Client> {
  const client = new pg.Client({ connectionString });
  try {
    await client.connect();
    return client;
  } catch (error) {
    throw new MigrateError('DB_CONNECT_FAILED', `no se pudo conectar a PostgreSQL: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}

async function ensureDatabase(url: string): Promise<void> {
  const target = new URL(url);
  const name = decodeURIComponent(target.pathname.slice(1));
  target.pathname = MAINTENANCE_DB;
  const admin = await connect(target.toString());
  try {
    const found = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (found.rowCount !== 0) return;
    await admin.query(`CREATE DATABASE ${admin.escapeIdentifier(name)}`);
    log('info', 'DB_CREATED', { database: name });
  } catch (error) {
    if (error instanceof MigrateError) throw error;
    throw new MigrateError('DB_CREATE_FAILED', `no se pudo crear ${name}`, { cause: error });
  } finally {
    await admin.end();
  }
}

async function main(): Promise<void> {
  const url = databaseUrl();
  await ensureDatabase(url);
  const client = await connect(url);
  try {
    const applied = await runMigrations(client, readdirSync(migrationsDir), (file) => readFileSync(new URL(file, migrationsDir), 'utf8'));
    applied.forEach((file) => log('info', 'MIGRATION_APPLIED', { file }));
    log('info', 'DB_UP_TO_DATE', { applied: applied.length });
  } finally {
    await client.end();
  }
}

try {
  await main();
} catch (error) {
  const code = error instanceof MigrateError ? error.code : 'MIGRATE_FAILED';
  log('error', code, { message: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
}
