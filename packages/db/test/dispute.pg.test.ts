// Disputa en PostgreSQL real: alerta de origen, disputa abierta, raíz anclada del hito y audit_logs.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { receiptPayload, signAntifraudReceipt, type MilestoneRef, type SignedReceipt } from '@code-witness/core';
import type pg from 'pg';
import {
  createPool, inTransaction, insertAudit, insertDisputeAudit, insertReceipt, latestBlockedRelease, milestoneAnchoredRoot, openDisputeAction, pendingDispute,
  recordAction, settleDispute, updateAction,
} from '../src/index.ts';
import { createEscrowTracker } from './pg-cleanup.ts';
import { pgSkip } from './pg-env.ts';

const url = process.env.TEST_DATABASE_URL;
const escrows = createEscrowTracker(url);
const ref = (): MilestoneRef => ({ escrowId: escrows.next(), milestoneIndex: 1 });

async function anchoredReceipt(pool: pg.Pool, target: MilestoneRef, status: 'pending' | 'confirmed'): Promise<string> {
  const payload = receiptPayload({ type: 'antifraud', ...target, receiver: Keypair.random().publicKey(), amount: '3.0000000', invoiceHash: 'aa'.repeat(32),
    milestoneNonce: 'bb'.repeat(32), skillPolicyHash: 'cc'.repeat(32), result: 'rejected' }, new Date());
  const signed = signAntifraudReceipt(payload, Keypair.random(), new Uint8Array(randomBytes(32)));
  const root = randomBytes(32);
  await inTransaction(pool, (client) => insertBatchOf(client, signed, root, status));
  return root.toString('hex');
}

/** Recibo, lote, hoja y marca batch_id/leaf_index en una transacción, como createBatch. */
async function insertBatchOf(client: pg.PoolClient, signed: SignedReceipt, root: Buffer, status: string): Promise<void> {
  const receipt = await insertReceipt(client, signed);
  const { rows: [batch] } = await client.query<{ id: number }>('INSERT INTO anchor_batches (tree_size, merkle_root, status) VALUES (1, $1, $2) RETURNING id', [root, status]);
  await client.query("INSERT INTO anchor_batch_leaves (batch_id, leaf_index, global_seq, source_table, row_id, leaf_hash) VALUES ($1, 0, $2, 'execution_receipts', $3, $4)",
    [batch?.id, receipt.globalSeq, receipt.id, randomBytes(32)]);
  await client.query('UPDATE execution_receipts SET batch_id = $1, leaf_index = 0 WHERE id = $2', [batch?.id, receipt.id]);
}

describe('disputa en PostgreSQL', { skip: pgSkip('disputa en PostgreSQL', url) }, () => {
  let pool: pg.Pool;
  before(() => { pool = createPool(url ?? ''); });
  after(async () => { await escrows.cleanup(); await pool.end(); });

  it('la alerta es el último bloqueo de la compuerta del hito, no una disputa ni otro hito', async () => {
    const target = ref();
    assert.equal(await latestBlockedRelease(pool, target), null, 'sin bloqueos');
    const blocked = await insertAudit(pool, 'release', { ref: target, entryIds: [], ok: false, failures: [{ rule: 'RECEIPT_REJECTED', detail: 'x' }] });
    await insertAudit(pool, 'release', { ref: { ...target, milestoneIndex: 0 }, entryIds: [], ok: false, failures: [] });
    await insertDisputeAudit(pool, { ref: target, ok: false, failures: [{ rule: 'NO_ALERT', detail: 'x' }] });
    assert.equal(await latestBlockedRelease(pool, target), blocked, 'id del bloqueo de release');
  });

  it('el lote armado a mano marca batch_id y leaf_index en su recibo: no deja hojas huérfanas', async () => {
    const target = ref();
    await anchoredReceipt(pool, target, 'confirmed');
    const { rows } = await pool.query<{ batch_id: number | null; leaf_index: number | null }>(
      'SELECT batch_id, leaf_index FROM execution_receipts WHERE escrow_id = $1', [target.escrowId]);
    assert.ok(rows[0]?.batch_id !== null, 'batch_id marcado');
    assert.equal(rows[0]?.leaf_index, 0, 'leaf_index marcado');
  });

  it('la raíz es la del lote confirmado más reciente con filas del hito', async () => {
    const target = ref();
    assert.equal(await milestoneAnchoredRoot(pool, target), null, 'sin lotes');
    const confirmed = await anchoredReceipt(pool, target, 'confirmed');
    await anchoredReceipt(pool, target, 'pending');
    assert.equal(await milestoneAnchoredRoot(pool, target), confirmed, 'ignora el lote pending');
  });

  it('una disputa enviada, incierta o confirmada queda abierta; una fallida no', async () => {
    const target = ref();
    const id = await recordAction(pool, target, 'dispute', 'ab'.repeat(32), 'xdr');
    assert.deepEqual(await openDisputeAction(pool, target), { txHash: 'ab'.repeat(32), status: 'submitting' }, 'submitting');
    await updateAction(pool, id, 'failed');
    assert.equal(await openDisputeAction(pool, target), null, 'failed no bloquea');
  });

  it('una disputa incierta se cierra una sola vez, con su registro en audit_logs', async () => {
    const target = ref();
    const id = await recordAction(pool, target, 'dispute', 'ef'.repeat(32), 'xdr');
    await updateAction(pool, id, 'uncertain');
    assert.deepEqual(await pendingDispute(pool, target), { actionId: id, txHash: 'ef'.repeat(32), signedXdr: 'xdr', status: 'uncertain' }, 'pendiente');
    const record = { ref: target, ok: false, failures: [{ rule: 'DISPUTE_FAILED', detail: 'x' }] };
    assert.equal(await settleDispute(pool, id, record, 'failed'), true, 'cerrada');
    assert.equal(await settleDispute(pool, id, record, 'success'), false, 'no se reescribe');
    assert.equal(await pendingDispute(pool, target), null, 'ya no está pendiente');
    const { rows } = await pool.query("SELECT result FROM audit_logs WHERE escrow_id = $1 AND action = 'dispute'", [target.escrowId]);
    assert.deepEqual(rows, [{ result: 'blocked' }], 'un solo registro');
  });

  it('audit_logs guarda failures como arreglo JSON y la raíz en bytes', async () => {
    const target = ref();
    const root = 'cd'.repeat(32);
    const id = await insertDisputeAudit(pool, { ref: target, ok: true, failures: [], merkleRootHex: root });
    const { rows: [row] } = await pool.query<{ failures: unknown; merkle_root: Buffer; action: string; result: string }>('SELECT * FROM audit_logs WHERE id = $1', [id]);
    assert.deepEqual(row?.failures, [], 'arreglo vacío, no {}');
    assert.equal(row?.merkle_root.toString('hex'), root, 'raíz');
    assert.deepEqual([row?.action, row?.result], ['dispute', 'approved'], 'acción y resultado');
  });
});
