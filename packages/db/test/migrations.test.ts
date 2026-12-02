import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MigrateError, pendingMigrations, runMigrations, type SqlClient } from '../src/migrations.ts';

function fakeClient(applied: string[], failOn?: string): SqlClient & { log: string[] } {
  const log: string[] = [];
  return {
    log,
    async query(sql: string, params: unknown[] = []) {
      log.push(params.length ? `${sql} ${JSON.stringify(params)}` : sql);
      if (failOn && sql === failOn) throw new Error('fallo simulado');
      if (sql.startsWith('SELECT filename')) return { rows: applied.map((filename) => ({ filename })) };
      return { rows: [] };
    },
  };
}

const sqlOf = (file: string): string => `-- ${file}`;

describe('pendingMigrations', () => {
  it('devuelve los .sql sin aplicar en orden de nombre', () => {
    const pending = pendingMigrations(['002_b.sql', 'README.md', '001_a.sql', '003_c.sql'], new Set(['002_b.sql']));
    assert.deepEqual(pending, ['001_a.sql', '003_c.sql'], 'solo .sql pendientes y ordenados');
  });
});

describe('runMigrations', () => {
  it('aplica cada pendiente en su propia transacción', async () => {
    const client = fakeClient([]);
    const applied = await runMigrations(client, ['001_a.sql'], sqlOf);
    assert.deepEqual(applied, ['001_a.sql'], 'debe informar la aplicada');
    assert.deepEqual(client.log.slice(-4, -1), ['BEGIN', '-- 001_a.sql', 'INSERT INTO _schema_migrations (filename) VALUES ($1) ["001_a.sql"]'], 'BEGIN, SQL y registro');
  });

  it('no repite una migración ya aplicada', async () => {
    const client = fakeClient(['001_a.sql']);
    assert.deepEqual(await runMigrations(client, ['001_a.sql'], sqlOf), [], 'no hay nada que aplicar');
  });

  it('hace ROLLBACK y falla con MIGRATION_FAILED si una migración falla', async () => {
    const client = fakeClient([], '-- 001_a.sql');
    await assert.rejects(runMigrations(client, ['001_a.sql'], sqlOf), (error: unknown) => error instanceof MigrateError && error.code === 'MIGRATION_FAILED', 'código propio');
    assert.equal(client.log.at(-1), 'ROLLBACK', 'la transacción debe deshacerse');
  });
});
