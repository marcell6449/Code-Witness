// Reserva huérfana en PostgreSQL: G5 reservó y el proceso cayó antes de escribir en escrow_actions.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { receiptPayload, signAntifraudReceipt, type MilestoneRef } from '@code-witness/core';
import type pg from 'pg';
import { blockedReservation, createPool, insertNonce, insertReceipt, orphanReservation, recordAction, recordedTxHashes, reserve, settleOrphan, type OrphanReservation } from '../src/index.ts';
import { createEscrowTracker } from './pg-cleanup.ts';
import { pgSkip } from './pg-env.ts';

const url = process.env.TEST_DATABASE_URL;
const escrows = createEscrowTracker(url);

async function reserved(pool: pg.Pool): Promise<{ ref: MilestoneRef; ids: number[] }> {
  const ref = { escrowId: escrows.next(), milestoneIndex: 0 };
  await insertNonce(pool, ref, new Uint8Array(randomBytes(32)), new Uint8Array(randomBytes(32)));
  const payload = receiptPayload({ type: 'antifraud', ...ref, receiver: Keypair.random().publicKey(), amount: '3.0000000', invoiceHash: 'aa'.repeat(32),
    milestoneNonce: 'bb'.repeat(32), skillPolicyHash: 'cc'.repeat(32), result: 'approved' }, new Date());
  const ids = [(await insertReceipt(pool, signAntifraudReceipt(payload, Keypair.random(), new Uint8Array(randomBytes(32))))).id];
  assert.equal(await reserve(pool, ids, ref), true, 'reservado');
  return { ref, ids };
}

async function mustFind(pool: pg.Pool, ref: MilestoneRef): Promise<OrphanReservation> {
  const orphan = await orphanReservation(pool, ref);
  assert.ok(orphan !== null, 'huérfana encontrada');
  return orphan;
}

describe('reserva huérfana en PostgreSQL', { skip: pgSkip('reserva huérfana en PostgreSQL', url) }, () => {
  let pool: pg.Pool;
  before(() => { pool = createPool(url ?? ''); });
  after(async () => { await escrows.cleanup(); await pool.end(); });

  it('reserva sin fila en escrow_actions: no es una reserva registrada, pero sí huérfana', async () => {
    const { ref, ids } = await reserved(pool);
    assert.equal(await blockedReservation(pool, ref), null, 'la vía antigua no la ve');
    const orphan = await mustFind(pool, ref);
    assert.deepEqual(orphan.receiptIds, ids, 'sus recibos');
    assert.ok(Math.abs(orphan.reservedAtSeconds - Date.now() / 1000) < 60, 'hora de la reserva');
  });

  it('con una acción en curso no es huérfana', async () => {
    const { ref } = await reserved(pool);
    await recordAction(pool, ref, 'approve-and-release', 'ab'.repeat(32), 'xdr');
    assert.equal(await orphanReservation(pool, ref), null, 'la resuelve la vía por hash');
  });

  it('liberarla permite reservar de nuevo', async () => {
    const { ref, ids } = await reserved(pool);
    assert.equal(await settleOrphan(pool, ref, await mustFind(pool, ref), 'release'), true, 'liberada');
    assert.equal(await reserve(pool, ids, ref), true, 'vuelve a reservar');
  });

  it('consumirla la cierra para siempre', async () => {
    const { ref, ids } = await reserved(pool);
    assert.equal(await settleOrphan(pool, ref, await mustFind(pool, ref), 'consume'), true, 'consumida');
    assert.equal(await reserve(pool, ids, ref), false, 'no se paga dos veces');
  });

  it('si la reserva cambió o apareció una acción desde la lectura, no toca nada', async () => {
    const { ref, ids } = await reserved(pool);
    const stale = await mustFind(pool, ref);
    assert.equal(await settleOrphan(pool, ref, { ...stale, token: '2000-01-01 00:00:00+00' }, 'release'), false, 'otra reserva');
    await recordAction(pool, ref, 'approve-and-release', 'cd'.repeat(32), 'xdr');
    assert.equal(await settleOrphan(pool, ref, stale, 'release'), false, 'ya hay acción');
    assert.equal(await reserve(pool, ids, ref), false, 'sigue reservada');
  });

  it('los hashes registrados excluyen los pagos del propio hito: no explican nada', async () => {
    const { ref } = await reserved(pool);
    const other = { ...ref, milestoneIndex: 1 };
    await recordAction(pool, other, 'approve-and-release', '11'.repeat(32), 'xdr');
    await recordAction(pool, ref, 'dispute', '22'.repeat(32), 'xdr');
    await recordAction(pool, ref, 'approve-and-release', '33'.repeat(32), 'xdr');
    const hashes = await recordedTxHashes(pool, ref);
    assert.deepEqual([hashes.has('11'.repeat(32)), hashes.has('22'.repeat(32)), hashes.has('33'.repeat(32))], [true, true, false], 'solo los ajenos al pago del hito');
  });
});
