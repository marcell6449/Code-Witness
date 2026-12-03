// Nonces de hito y recibos en PostgreSQL (CLAUDE.md §9). Una factura por hito: el nonce es la PK.
import type { MilestoneRef, SignedReceipt } from '@code-witness/core';
import type pg from 'pg';

type Queryable = Pick<pg.Pool, 'query'>;
const UNIQUE_VIOLATION = '23505';

export interface StoredNonce { nonce: Uint8Array; invoiceHash: Uint8Array; reservedAt: Date | null; consumedAt: Date | null }

export async function findNonce(db: Queryable, ref: MilestoneRef): Promise<StoredNonce | null> {
  const { rows: [row] } = await db.query<{ nonce: Buffer; invoice_hash: Buffer; reserved_at: Date | null; consumed_at: Date | null }>(
    'SELECT nonce, invoice_hash, reserved_at, consumed_at FROM milestone_nonces WHERE escrow_id = $1 AND milestone_index = $2',
    [ref.escrowId, ref.milestoneIndex]);
  return row === undefined ? null : {
    nonce: new Uint8Array(row.nonce), invoiceHash: new Uint8Array(row.invoice_hash), reservedAt: row.reserved_at, consumedAt: row.consumed_at,
  };
}

/** false si el hito ya tenía nonce (la PK lo impide). */
export async function insertNonce(db: Queryable, ref: MilestoneRef, nonce: Uint8Array, invoiceHash: Uint8Array): Promise<boolean> {
  try {
    await db.query('INSERT INTO milestone_nonces (escrow_id, milestone_index, nonce, invoice_hash) VALUES ($1, $2, $3, $4)',
      [ref.escrowId, ref.milestoneIndex, Buffer.from(nonce), Buffer.from(invoiceHash)]);
    return true;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === UNIQUE_VIOLATION) return false;
    throw error;
  }
}

/** La misma factura (hash) registrada para otro hito o escrow. */
export async function invoiceUsedElsewhere(db: Queryable, ref: MilestoneRef, invoiceHash: Uint8Array): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT 1 FROM milestone_nonces WHERE invoice_hash = $3 AND NOT (escrow_id = $1 AND milestone_index = $2)
     UNION ALL
     SELECT 1 FROM execution_receipts WHERE invoice_hash = $3 AND NOT (escrow_id = $1 AND milestone_index = $2) LIMIT 1`,
    [ref.escrowId, ref.milestoneIndex, Buffer.from(invoiceHash)]);
  return rows.length > 0;
}

const hexBytes = (hex: string): Buffer => Buffer.from(hex, 'hex');

export async function insertReceipt(db: Queryable, receipt: SignedReceipt): Promise<{ id: number; globalSeq: number }> {
  const p = receipt.payload;
  const { rows: [row] } = await db.query<{ id: number; global_seq: number }>(
    `INSERT INTO execution_receipts (kind, escrow_id, milestone_index, receiver, amount, invoice_hash, milestone_nonce,
       skill_policy_hash, result, payload, canonical_payload, salt, receipt_hash, issuer_pubkey, signature, issued_at, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) RETURNING id, global_seq`,
    [p.type, p.escrowId, p.milestoneIndex, p.receiver, p.amount, hexBytes(p.invoiceHash), hexBytes(p.milestoneNonce),
      hexBytes(p.skillPolicyHash), p.result, JSON.stringify(p), Buffer.from(receipt.canonicalPayload), Buffer.from(receipt.salt),
      Buffer.from(receipt.receiptHash), receipt.issuerPubkey, Buffer.from(receipt.signature), p.issuedAt, p.expiresAt]);
  if (row === undefined) throw new Error('INSERT de recibo sin fila devuelta');
  return { id: row.id, globalSeq: row.global_seq };
}
