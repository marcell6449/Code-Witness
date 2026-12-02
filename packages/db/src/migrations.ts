// Aplica las migraciones numeradas pendientes, cada una en su propia transacción (CLAUDE.md §11).
// El cliente se inyecta para poder probar la lógica sin base de datos.

export interface SqlClient {
  query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

export type MigrateErrorCode = 'DB_PASSWORD_PLACEHOLDER' | 'DB_CONNECT_FAILED' | 'DB_CREATE_FAILED' | 'MIGRATION_FAILED';
export class MigrateError extends Error {
  constructor(readonly code: MigrateErrorCode, message: string, options?: { cause?: unknown }) { super(message, options); }
}

const MIGRATIONS_TABLE = 'CREATE TABLE IF NOT EXISTS _schema_migrations (filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ DEFAULT now())';

/** Archivos .sql que aún no están en `applied`, en orden de nombre. */
export function pendingMigrations(files: readonly string[], applied: ReadonlySet<string>): string[] {
  return files.filter((file) => file.endsWith('.sql') && !applied.has(file)).sort();
}

async function appliedMigrations(client: SqlClient): Promise<Set<string>> {
  const result = await client.query('SELECT filename FROM _schema_migrations');
  return new Set(result.rows.map((row) => String(row['filename'])));
}

async function applyOne(client: SqlClient, file: string, sql: string): Promise<void> {
  await client.query('BEGIN');
  try {
    await client.query(sql);
    await client.query('INSERT INTO _schema_migrations (filename) VALUES ($1)', [file]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw new MigrateError('MIGRATION_FAILED', `falló ${file}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}

/** Aplica las pendientes y devuelve sus nombres; vacío significa "al día". */
export async function runMigrations(client: SqlClient, files: readonly string[], readSql: (file: string) => string): Promise<string[]> {
  await client.query(MIGRATIONS_TABLE);
  const pending = pendingMigrations(files, await appliedMigrations(client));
  for (const file of pending) await applyOne(client, file, readSql(file));
  return pending;
}
