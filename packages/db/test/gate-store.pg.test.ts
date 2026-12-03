// Compuerta en PostgreSQL real: dos reservas concurrentes (solo una gana), liberar, consumir y audit_logs.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { receiptPayload, signAntifraudReceipt, type MilestoneRef } from '@code-witness/core';
import type pg from 'pg';
import { blockedReservation, consumeReservation, createPool, recordAction, updateAction, insertAudit, insertNonce, insertReceipt, latestReceipts, releaseReservation, reserve } from '../src/index.ts';
import { createEscrowTracker } from './pg-cleanup.ts';
import { pgSkip } from './pg-env.ts';

const url = process.env.TEST_DATABASE_URL;
const escrows = createEscrowTracker(url);

async function seed(pool: pg.Pool, ref: MilestoneRef, results: ('approved' | 'rejected')[]): Promise<number[]> {
  await insertNonce(pool, ref, new Uint8Array(randomBytes(32)), new Uint8Array(randomBytes(32)));
  const ids: number[] = [];
  for (const [index, result] of results.entries()) {
    const payload = receiptPayload({ type: 'antifraud', ...ref, receiver: Keypair.random().publicKey(), amount: '3.0000000', invoiceHash: 'aa'.repeat(32),
      milestoneNonce: 'bb'.repeat(32), skillPolicyHash: 'cc'.repeat(32), result }, new Date(Date.now() + index * 1000));
    ids.push((await insertReceipt(pool, signAntifraudReceipt(payload, Keypair.random(), new Uint8Array(randomBytes(32))))).id);
  }
  return ids;
}

describe('compuerta en PostgreSQL', { skip: pgSkip('compuerta en PostgreSQL', url) }, () => {
  let pool: pg.Pool;
  const ref = (): MilestoneRef => ({ escrowId: escrows.next(), milestoneIndex: 0 });
  before(() => { pool = createPool(url ?? ''); });
  after(async () => { await escrows.cleanup(); await pool.end(); });

  it('dos reservas concurrentes del mismo hito: solo una gana', async () => {
    const target = ref();
    const ids = await seed(pool, target, ['approved']);
    const results = await Promise.all(Array.from({ length: 6 }, () => reserve(pool, ids, target)));
    assert.equal(results.filter(Boolean).length, 1, 'una sola reserva');
  });

  it('liberar permite reservar de nuevo; consumir lo impide para siempre', async () => {
    const target = ref();
    const ids = await seed(pool, target, ['approved']);
    assert.equal(await reserve(pool, ids, target), true, 'primera');
    await releaseReservation(pool, ids, target);
    assert.equal(await reserve(pool, ids, target), true, 'tras liberar');
    await consumeReservation(pool, ids, target);
    await releaseReservation(pool, ids, target);
    assert.equal(await reserve(pool, ids, target), false, 'consumido');
  });

  it('una reserva parcial hace ROLLBACK', async () => {
    const target = ref();
    const ids = await seed(pool, target, ['approved']);
    assert.equal(await reserve(pool, [...ids, 999_999_999], target), false, 'falta un recibo');
    assert.equal(await reserve(pool, ids, target), true, 'nada quedó reservado');
  });

  it('elige el recibo más reciente por tipo', async () => {
    const target = ref();
    const ids = await seed(pool, target, ['approved', 'rejected']);
    assert.equal((await latestReceipts(pool, target)).antifraud?.id, ids[1], 'el último emitido');
  });

  it('audit_logs guarda los fallos como arreglo JSON', async () => {
    const target = ref();
    const id = await insertAudit(pool, 'release', { ref: target, entryIds: [1, 2], ok: false, failures: [{ rule: 'MISSING_RECEIPT', detail: 'x' }] });
    const { rows } = await pool.query<{ failures: unknown; entry_ids: number[] }>('SELECT failures, entry_ids FROM audit_logs WHERE id = $1', [id]);
    assert.deepEqual(rows[0], { failures: [{ rule: 'MISSING_RECEIPT', detail: 'x' }], entry_ids: [1, 2] });
  });
  it('blockedReservation: acción incierta con sus recibos reservados; nada tras resolverla', async () => {
    const target = ref();
    const ids = await seed(pool, target, ['approved']);
    assert.equal(await blockedReservation(pool, target), null, 'sin acción');
    await reserve(pool, ids, target);
    const actionId = await recordAction(pool, target, 'approve-and-release', 'ab'.repeat(32), 'xdr');
    await updateAction(pool, actionId, 'uncertain');
    assert.deepEqual(await blockedReservation(pool, target), { actionId, txHash: 'ab'.repeat(32), signedXdr: 'xdr', status: 'uncertain', receiptIds: ids });
    await consumeReservation(pool, ids, target);
    await updateAction(pool, actionId, 'success');
    assert.equal(await blockedReservation(pool, target), null, 'resuelta');
  });
});
