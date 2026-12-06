// Limpieza de lo que insertan las suites de PostgreSQL. Las tablas son append-only y el rol de la app no
// borra: se usa el superusuario (MIGRATE_DATABASE_URL) con los triggers desactivados solo en esa
// transacción, y únicamente contra una BD cuyo nombre termina en _test. Nunca imprime las URL.
import { randomBytes } from 'node:crypto';
import { StrKey } from '@stellar/stellar-sdk';
import pg from 'pg';

const TEST_SUFFIX = '_test';

export class PgCleanupError extends Error {
  constructor(readonly code: 'PG_CLEANUP_CONFIG' | 'PG_CLEANUP_NOT_TEST_DB', detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'PgCleanupError';
  }
}

const databaseName = (url: string): string => decodeURIComponent(new URL(url).pathname.slice(1));

/** URL del superusuario apuntada a la BD de pruebas. Fail-closed: sin sufijo _test no hay limpieza. */
export function adminUrlFor(testUrl: string, migrateUrl: string | undefined): string {
  if (!migrateUrl) throw new PgCleanupError('PG_CLEANUP_CONFIG', 'falta MIGRATE_DATABASE_URL en packages/db/.env');
  const name = databaseName(testUrl);
  if (!name.endsWith(TEST_SUFFIX)) throw new PgCleanupError('PG_CLEANUP_NOT_TEST_DB', `la BD "${name}" no termina en ${TEST_SUFFIX}`);
  const admin = new URL(migrateUrl);
  admin.pathname = `/${name}`;
  return admin.toString();
}

const OWN_LEAVES = `(source_table = 'memory_entries' AND row_id IN (SELECT id FROM memory_entries WHERE escrow_id = ANY($1)))
  OR (source_table = 'execution_receipts' AND row_id IN (SELECT id FROM execution_receipts WHERE escrow_id = ANY($1)))`;
const BY_ESCROW = ['memory_entries', 'execution_receipts', 'milestone_nonces', 'escrow_actions', 'audit_logs', 'skill_policies'];

async function deleteRows(client: pg.Client, escrowIds: string[]): Promise<void> {
  const { rows } = await client.query<{ batch_id: string }>(`SELECT DISTINCT batch_id FROM anchor_batch_leaves WHERE ${OWN_LEAVES}`, [escrowIds]);
  await client.query(`DELETE FROM anchor_batch_leaves WHERE ${OWN_LEAVES}`, [escrowIds]);
  for (const table of BY_ESCROW) await client.query(`DELETE FROM ${table} WHERE escrow_id = ANY($1)`, [escrowIds]);
  await client.query("DELETE FROM chain_head WHERE split_part(stream_id, ':', 1) = ANY($1)", [escrowIds]);
  await client.query(
    `DELETE FROM anchor_batches b WHERE b.id = ANY($1::bigint[]) AND NOT EXISTS (SELECT 1 FROM anchor_batch_leaves l WHERE l.batch_id = b.id)`,
    [rows.map((row) => row.batch_id)]);
}

async function assertTestDatabase(client: pg.Client): Promise<void> {
  const { rows: [row] } = await client.query<{ name: string }>('SELECT current_database() AS name');
  if (!row?.name.endsWith(TEST_SUFFIX)) throw new PgCleanupError('PG_CLEANUP_NOT_TEST_DB', 'la conexión no es a una BD _test');
}

async function deleteEscrows(adminUrl: string, escrowIds: string[]): Promise<void> {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await assertTestDatabase(client);
    await client.query('BEGIN');
    await client.query('SET LOCAL session_replication_role = replica');
    await deleteRows(client, escrowIds);
    await client.query('COMMIT');
  } finally {
    await client.end(); // sin COMMIT, cerrar la conexión deshace la transacción
  }
}

export interface EscrowTracker {
  /** escrowId aleatorio que cleanup() borrará. */
  next(): string;
  cleanup(): Promise<void>;
}

export function createEscrowTracker(testUrl: string | undefined, migrateUrl = process.env.MIGRATE_DATABASE_URL): EscrowTracker {
  const created: string[] = [];
  return {
    next: () => {
      const escrowId = StrKey.encodeContract(randomBytes(32));
      created.push(escrowId);
      return escrowId;
    },
    cleanup: async () => {
      if (testUrl === undefined || created.length === 0) return;
      await deleteEscrows(adminUrlFor(testUrl, migrateUrl), created);
    },
  };
}
