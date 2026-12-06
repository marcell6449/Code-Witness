// Lecturas y escrituras de POST /api/escrows/dispute (CLAUDE.md §7): alerta de origen, raíz anclada del hito,
// disputa previa en escrow_actions y su registro en audit_logs (failures con JSON.stringify, §18).
import type { MilestoneRef } from '@code-witness/core';
import type pg from 'pg';
import { inTransaction } from './memory.ts';

type Queryable = Pick<pg.Pool, 'query'>;

export const DISPUTE_ACTION = 'dispute';
/** Estados de escrow_actions que impiden una segunda disputa a ciegas: enviada, incierta o confirmada. */
const OPEN_STATES = ['submitting', 'uncertain', 'success'];

/** Id del último bloqueo de la compuerta (action 'release', result 'blocked') del hito; null si no hubo. */
export async function latestBlockedRelease(db: Queryable, ref: MilestoneRef): Promise<number | null> {
  const { rows: [row] } = await db.query<{ id: number }>(
    `SELECT id FROM audit_logs WHERE escrow_id = $1 AND milestone_index = $2 AND action = 'release' AND result = 'blocked'
     ORDER BY id DESC LIMIT 1`, [ref.escrowId, ref.milestoneIndex]);
  return row?.id ?? null;
}

/** Raíz (hex) del lote confirmado más reciente que contiene una memoria o un recibo del hito. */
export async function milestoneAnchoredRoot(db: Queryable, ref: MilestoneRef): Promise<string | null> {
  const { rows: [row] } = await db.query<{ merkle_root: Buffer }>(
    `SELECT b.merkle_root FROM anchor_batches b JOIN anchor_batch_leaves l ON l.batch_id = b.id
     LEFT JOIN memory_entries m ON l.source_table = 'memory_entries' AND m.id = l.row_id
     LEFT JOIN execution_receipts r ON l.source_table = 'execution_receipts' AND r.id = l.row_id
     WHERE b.status = 'confirmed' AND ((m.escrow_id = $1 AND m.milestone_index = $2) OR (r.escrow_id = $1 AND r.milestone_index = $2))
     ORDER BY b.id DESC LIMIT 1`, [ref.escrowId, ref.milestoneIndex]);
  return row === undefined ? null : row.merkle_root.toString('hex');
}

/** Disputa anterior del hito que sigue abierta, incierta o confirmada (no se reintenta a ciegas). */
export async function openDisputeAction(db: Queryable, ref: MilestoneRef): Promise<{ txHash: string; status: string } | null> {
  const { rows: [row] } = await db.query<{ tx_hash: string | null; status: string }>(
    `SELECT tx_hash, status FROM escrow_actions WHERE escrow_id = $1 AND milestone_index = $2 AND action = $3 AND status = ANY($4::text[])
     ORDER BY id DESC LIMIT 1`, [ref.escrowId, ref.milestoneIndex, DISPUTE_ACTION, OPEN_STATES]);
  return row === undefined ? null : { txHash: row.tx_hash ?? '', status: row.status };
}

export interface DisputeAuditRecord { ref: MilestoneRef; ok: boolean; failures: { rule: string; detail: string }[]; merkleRootHex?: string }

export interface PendingDispute { actionId: number; txHash: string; signedXdr: string; status: string }

/** Disputa enviada o incierta del hito, para scripts/resolve-uncertain-dispute.ts. */
export async function pendingDispute(db: Queryable, ref: MilestoneRef): Promise<PendingDispute | null> {
  const { rows: [row] } = await db.query<{ id: number; tx_hash: string | null; signed_xdr: string | null; status: string }>(
    `SELECT id, tx_hash, signed_xdr, status FROM escrow_actions WHERE escrow_id = $1 AND milestone_index = $2 AND action = $3
     AND status IN ('submitting', 'uncertain') ORDER BY id DESC LIMIT 1`, [ref.escrowId, ref.milestoneIndex, DISPUTE_ACTION]);
  if (row === undefined) return null;
  if (row.tx_hash === null || row.signed_xdr === null) throw new Error(`la acción ${row.id} no guardó tx_hash ni XDR: revisión manual`);
  return { actionId: row.id, txHash: row.tx_hash, signedXdr: row.signed_xdr, status: row.status };
}

/** Cierra la disputa pendiente y la audita en una transacción; false si ya no estaba pendiente. */
export function settleDispute(pool: pg.Pool, actionId: number, record: DisputeAuditRecord, status: 'success' | 'failed'): Promise<boolean> {
  return inTransaction(pool, async (client) => {
    const updated = await client.query(
      "UPDATE escrow_actions SET status = $2 WHERE id = $1 AND status IN ('submitting', 'uncertain')", [actionId, status]);
    if (updated.rowCount !== 1) return false;
    await insertDisputeAudit(client, record);
    return true;
  });
}

export async function insertDisputeAudit(db: Queryable, record: DisputeAuditRecord): Promise<number> {
  const { rows: [row] } = await db.query<{ id: number }>(
    `INSERT INTO audit_logs (action, entry_ids, result, failures, escrow_id, milestone_index, merkle_root)
     VALUES ($1, '{}'::bigint[], $2, $3::jsonb, $4, $5, $6) RETURNING id`,
    [DISPUTE_ACTION, record.ok ? 'approved' : 'blocked', JSON.stringify(record.failures), record.ref.escrowId, record.ref.milestoneIndex,
      record.merkleRootHex === undefined ? null : Buffer.from(record.merkleRootHex, 'hex')]);
  if (row === undefined) throw new Error('INSERT en audit_logs sin fila devuelta');
  return row.id;
}
