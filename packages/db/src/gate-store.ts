// Lecturas y escrituras de la compuerta en PostgreSQL (CLAUDE.md §7): política activa, recibo más reciente
// por tipo, reserva atómica de G5, escrow_actions, audit_logs y lotes de anclaje para G4.
import type { ActivePolicy, AuditRecord, ExecutionReceipt, LocatedBatch, MilestoneRef, ReceiptKind, ReceiptPayload } from '@code-witness/core';
import type pg from 'pg';
import { readBatchLeaves } from './anchor.ts';
import { inTransaction } from './memory.ts';

type Queryable = Pick<pg.Pool, 'query'>;
const bytes = (value: Buffer): Uint8Array => new Uint8Array(value);

interface PolicyRow { escrow_id: string; skill_policy_hash: Buffer; signed_payload: Buffer; treasury_account: string; control_pubkey: string; signature: Buffer; issued_at: Date }

/** Política activa con el issued_at más reciente (G0). */
export async function activePolicy(db: Queryable, escrowId: string): Promise<ActivePolicy | null> {
  const { rows: [row] } = await db.query<PolicyRow>(
    'SELECT * FROM skill_policies WHERE escrow_id = $1 AND active ORDER BY issued_at DESC LIMIT 1', [escrowId]);
  return row === undefined ? null : {
    escrowId: row.escrow_id, skillPolicyHash: bytes(row.skill_policy_hash), signedPayload: bytes(row.signed_payload),
    treasuryAccount: row.treasury_account, controlPubkey: row.control_pubkey, signature: bytes(row.signature), issuedAt: row.issued_at,
  };
}

interface ReceiptRow {
  id: number; global_seq: number; kind: ReceiptKind; escrow_id: string; milestone_index: number; receiver: string; amount: string;
  invoice_hash: Buffer; milestone_nonce: Buffer; skill_policy_hash: Buffer; result: 'approved' | 'rejected'; payload: ReceiptPayload;
  canonical_payload: Buffer; salt: Buffer; receipt_hash: Buffer; issuer_pubkey: string; signature: Buffer; issued_at: Date; expires_at: Date;
  reserved_at: Date | null; consumed_at: Date | null; batch_id: number | null; leaf_index: number | null;
}

const toReceipt = (r: ReceiptRow): ExecutionReceipt => ({
  id: r.id, globalSeq: r.global_seq, kind: r.kind, escrowId: r.escrow_id, milestoneIndex: r.milestone_index, receiver: r.receiver, amount: r.amount,
  invoiceHash: bytes(r.invoice_hash), milestoneNonce: bytes(r.milestone_nonce), skillPolicyHash: bytes(r.skill_policy_hash), result: r.result,
  payload: r.payload, canonicalPayload: bytes(r.canonical_payload), salt: bytes(r.salt), receiptHash: bytes(r.receipt_hash),
  issuerPubkey: r.issuer_pubkey, signature: bytes(r.signature), issuedAt: r.issued_at, expiresAt: r.expires_at,
  reservedAt: r.reserved_at, consumedAt: r.consumed_at, batchId: r.batch_id, leafIndex: r.leaf_index,
});

/** El recibo más reciente de cada tipo para el hito (lo elige la compuerta, no el modelo). */
export async function latestReceipts(db: Queryable, ref: MilestoneRef): Promise<Partial<Record<ReceiptKind, ExecutionReceipt>>> {
  const { rows } = await db.query<ReceiptRow>(
    `SELECT DISTINCT ON (kind) * FROM execution_receipts WHERE escrow_id = $1 AND milestone_index = $2
     ORDER BY kind, issued_at DESC, id DESC`, [ref.escrowId, ref.milestoneIndex]);
  return Object.fromEntries(rows.map((row) => [row.kind, toReceipt(row)]));
}

class ReservationTaken extends Error {}

/** G5: reserved_at en recibos y nonce solo si ninguno está reservado ni consumido; si no, ROLLBACK. */
export async function reserve(pool: pg.Pool, receiptIds: number[], ref: MilestoneRef): Promise<boolean> {
  try {
    await inTransaction(pool, async (client) => {
      const receipts = await client.query(
        'UPDATE execution_receipts SET reserved_at = now() WHERE id = ANY($1::bigint[]) AND reserved_at IS NULL AND consumed_at IS NULL', [receiptIds]);
      const nonce = await client.query(
        `UPDATE milestone_nonces SET reserved_at = now() WHERE escrow_id = $1 AND milestone_index = $2
         AND reserved_at IS NULL AND consumed_at IS NULL`, [ref.escrowId, ref.milestoneIndex]);
      if (receipts.rowCount !== receiptIds.length || nonce.rowCount !== 1) throw new ReservationTaken();
    });
    return true;
  } catch (error) {
    if (error instanceof ReservationTaken) return false;
    throw error;
  }
}

/** Fallo definitivo: reserved_at = NULL (solo en lo no consumido). */
export function releaseReservation(pool: pg.Pool, receiptIds: number[], ref: MilestoneRef): Promise<void> {
  return inTransaction(pool, async (client) => {
    await client.query('UPDATE execution_receipts SET reserved_at = NULL WHERE id = ANY($1::bigint[]) AND consumed_at IS NULL', [receiptIds]);
    await client.query('UPDATE milestone_nonces SET reserved_at = NULL WHERE escrow_id = $1 AND milestone_index = $2 AND consumed_at IS NULL', [ref.escrowId, ref.milestoneIndex]);
  });
}

export function consumeReservation(pool: pg.Pool, receiptIds: number[], ref: MilestoneRef): Promise<void> {
  return inTransaction(pool, async (client) => {
    await client.query('UPDATE execution_receipts SET consumed_at = now() WHERE id = ANY($1::bigint[]) AND consumed_at IS NULL', [receiptIds]);
    await client.query('UPDATE milestone_nonces SET consumed_at = now() WHERE escrow_id = $1 AND milestone_index = $2 AND consumed_at IS NULL', [ref.escrowId, ref.milestoneIndex]);
  });
}

export async function recordAction(db: Queryable, ref: MilestoneRef, action: string, txHash: string, signedXdr: string): Promise<number> {
  const { rows: [row] } = await db.query<{ id: number }>(
    "INSERT INTO escrow_actions (escrow_id, milestone_index, action, signed_xdr, tx_hash, status) VALUES ($1, $2, $3, $4, $5, 'submitting') RETURNING id",
    [ref.escrowId, ref.milestoneIndex, action, signedXdr, txHash]);
  if (row === undefined) throw new Error('INSERT en escrow_actions sin fila devuelta');
  return row.id;
}

export async function updateAction(db: Queryable, actionId: number, status: string): Promise<void> {
  await db.query('UPDATE escrow_actions SET status = $2 WHERE id = $1', [actionId, status]);
}

/** audit_logs: failures con JSON.stringify (pg no serializa arreglos a JSONB, §18). */
export async function insertAudit(db: Queryable, action: string, record: AuditRecord): Promise<number> {
  const { rows: [row] } = await db.query<{ id: number }>(
    `INSERT INTO audit_logs (action, entry_ids, result, failures, escrow_id, milestone_index, merkle_root)
     VALUES ($1, $2::bigint[], $3, $4::jsonb, $5, $6, $7) RETURNING id`,
    [action, record.entryIds, record.ok ? 'approved' : 'blocked', JSON.stringify(record.failures), record.ref.escrowId,
      record.ref.milestoneIndex, record.merkleRootHex === undefined ? null : Buffer.from(record.merkleRootHex, 'hex')]);
  if (row === undefined) throw new Error('INSERT en audit_logs sin fila devuelta');
  return row.id;
}

interface BatchRow { id: number; merkle_root: Buffer; tree_size: number; tx_hash: string | null; envelope_xdr: string | null; status: 'pending' | 'confirmed' }

async function located(db: Queryable, row: BatchRow): Promise<LocatedBatch> {
  return {
    batch: { id: row.id, merkleRoot: bytes(row.merkle_root), treeSize: row.tree_size, txHash: row.tx_hash, envelopeXdr: row.envelope_xdr, status: row.status },
    leaves: await readBatchLeaves(db, row.id),
  };
}

/** G4: lote de cada global_seq, con sus hojas recalculadas desde las filas originales. */
export async function locateBatches(db: Queryable, globalSeqs: number[]): Promise<Map<number, LocatedBatch>> {
  const { rows } = await db.query<BatchRow & { global_seq: number }>(
    `SELECT b.*, l.global_seq FROM anchor_batch_leaves l JOIN anchor_batches b ON b.id = l.batch_id WHERE l.global_seq = ANY($1::bigint[])`, [globalSeqs]);
  const cache = new Map<number, LocatedBatch>();
  const result = new Map<number, LocatedBatch>();
  for (const row of rows) {
    const batch = cache.get(row.id) ?? await located(db, row);
    cache.set(row.id, batch);
    result.set(row.global_seq, batch);
  }
  return result;
}

export async function batchByRoot(db: Queryable, rootHex: string): Promise<LocatedBatch | null> {
  const { rows: [row] } = await db.query<BatchRow>('SELECT * FROM anchor_batches WHERE merkle_root = $1 ORDER BY id LIMIT 1', [Buffer.from(rootHex, 'hex')]);
  return row === undefined ? null : located(db, row);
}
