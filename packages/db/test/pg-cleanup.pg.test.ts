// El limpiador de las suites PG: guarda de BD _test (sin red) y borrado completo de lo insertado (con PG).
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { createMemoryWriter } from '@code-witness/core';
import type pg from 'pg';
import { createAnchorStore, createMemoryStore, createPool, insertAudit, insertNonce, recordAction } from '../src/index.ts';
import { adminUrlFor, createEscrowTracker } from './pg-cleanup.ts';
import { pgSkip } from './pg-env.ts';

const url = process.env.TEST_DATABASE_URL;
const MIGRATE = 'postgres://postgres:x@localhost:5432/code_witness';

describe('adminUrlFor', () => {
  it('apunta el superusuario a la BD de pruebas, no a la principal', () => {
    const admin = adminUrlFor('postgres://app:x@localhost:5432/code_witness_test', MIGRATE);
    assert.equal(new URL(admin).pathname, '/code_witness_test', 'BD de pruebas');
  });

  it('se niega si la BD de pruebas no termina en _test', () => {
    assert.throws(() => adminUrlFor('postgres://app:x@localhost:5432/code_witness', MIGRATE), /PG_CLEANUP_NOT_TEST_DB/, 'nunca la principal');
  });

  it('se niega sin la URL del superusuario', () => {
    assert.throws(() => adminUrlFor('postgres://app:x@localhost:5432/code_witness_test', undefined), /PG_CLEANUP_CONFIG/, 'fail-closed');
  });
});

const COUNT = `SELECT
  (SELECT count(*) FROM memory_entries WHERE escrow_id = $1) + (SELECT count(*) FROM milestone_nonces WHERE escrow_id = $1)
  + (SELECT count(*) FROM escrow_actions WHERE escrow_id = $1) + (SELECT count(*) FROM audit_logs WHERE escrow_id = $1)
  + (SELECT count(*) FROM chain_head WHERE split_part(stream_id, ':', 1) = $1) AS rows`;

describe('limpieza en PostgreSQL', { skip: pgSkip('limpieza en PostgreSQL', url) }, () => {
  let pool: pg.Pool;
  before(() => { pool = createPool(url ?? ''); });
  after(() => pool.end());

  it('borra filas, hojas y lotes del escrow, también en tablas append-only', async () => {
    const tracker = createEscrowTracker(url);
    const ref = { escrowId: tracker.next(), milestoneIndex: 0 };
    const writer = createMemoryWriter({ store: createMemoryStore(pool), signer: Keypair.random(), randomBytes: (size) => new Uint8Array(randomBytes(size)) });
    const written = await writer.remember(ref, 'evidence', 'invoice', { a: 1 });
    await insertNonce(pool, ref, new Uint8Array(randomBytes(32)), new Uint8Array(randomBytes(32)));
    await recordAction(pool, ref, 'approve-and-release', 'ab'.repeat(32), 'xdr');
    await insertAudit(pool, 'release', { ref, entryIds: [], ok: false, failures: [] });
    const batch = await createAnchorStore(pool).createBatch();
    await tracker.cleanup();
    const { rows: [left] } = await pool.query<{ rows: string }>(COUNT, [ref.escrowId]);
    assert.equal(Number(left?.rows), 0, 'ninguna fila del escrow');
    const leaf = await pool.query('SELECT 1 FROM anchor_batch_leaves WHERE global_seq = $1', [written.globalSeq]);
    assert.equal(leaf.rowCount, 0, 'ninguna hoja huérfana');
    const empty = await pool.query(
      'SELECT 1 FROM anchor_batches b WHERE b.id = $1 AND NOT EXISTS (SELECT 1 FROM anchor_batch_leaves l WHERE l.batch_id = b.id)', [batch?.id]);
    assert.equal(empty.rowCount, 0, 'no queda un lote sin hojas');
  });
});
