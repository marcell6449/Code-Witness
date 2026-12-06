// Lotes de anclaje contra PostgreSQL real. Sin TEST_DATABASE_URL se omite. La cadena es simulada:
// el anclaje real en testnet se hace con una cuenta ANCHOR propia de esa BD (CLAUDE.md §9).
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { checkBatch, createMemoryWriter, leafHash, proofOf, verifyProof } from '@code-witness/core';
import type pg from 'pg';
import { createAnchorStore, createMemoryStore, createPool, readBatchLeaves } from '../src/index.ts';
import { createEscrowTracker } from './pg-cleanup.ts';
import { pgSkip } from './pg-env.ts';

const url = process.env.TEST_DATABASE_URL;
const escrows = createEscrowTracker(url);

describe('lotes de anclaje en PostgreSQL', { skip: pgSkip('lotes de anclaje en PostgreSQL', url) }, () => {
  let pool: pg.Pool;
  before(() => { pool = createPool(url ?? ''); });
  after(async () => { await escrows.cleanup(); await pool.end(); });

  it('crea el lote con las filas sin batch_id, las marca y el lote se recalcula', async () => {
    const writer = createMemoryWriter({ store: createMemoryStore(pool), signer: Keypair.random(), randomBytes: (size) => new Uint8Array(randomBytes(size)) });
    const ref = { escrowId: escrows.next(), milestoneIndex: 0 };
    const written = await writer.remember(ref, 'evidence', 'invoice', { invoice: 'x' });
    const store = createAnchorStore(pool);
    while ((await store.pendingBatch()) !== null) {
      const pending = await store.pendingBatch();
      if (pending) await store.confirm(pending.id, 0);
    }
    const batch = await store.createBatch();
    assert.ok(batch !== null, 'hay filas por anclar');
    const leaves = await readBatchLeaves(pool, batch.id);
    assert.deepEqual(checkBatch(batch, leaves), [], 'el lote se recalcula desde las filas');
    const mine = leaves.find((leaf) => leaf.globalSeq === written.globalSeq);
    assert.ok(mine !== undefined, 'la memoria quedó en el lote');
    const proof = proofOf(mine.leafIndex, leaves.map((leaf) => leaf.leafHash));
    assert.ok(mine.rowHash && verifyProof(leafHash(mine.rowHash), proof, batch.merkleRoot), 'prueba de inclusión');
    const { rows } = await pool.query<{ batch_id: number }>('SELECT batch_id FROM memory_entries WHERE id = $1', [written.entryId]);
    assert.equal(rows[0]?.batch_id, batch.id, 'fila marcada');
    await store.confirm(batch.id, 0);
    const next = await store.createBatch();
    const again = next === null ? [] : await readBatchLeaves(pool, next.id);
    assert.ok(!again.some((leaf) => leaf.globalSeq === written.globalSeq), 'una fila no entra en dos lotes');
    if (next !== null) await store.confirm(next.id, 0);
  });
});
