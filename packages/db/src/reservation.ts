// Reserva bloqueada de un hito (CLAUDE.md §7 G5) para scripts/resolve-reservation.ts: la última acción de
// pago sin resultado definitivo y los recibos reservados sin consumir.
import type { MilestoneRef } from '@code-witness/core';
import type pg from 'pg';

type Queryable = Pick<pg.Pool, 'query'>;

export interface BlockedReservation { actionId: number; txHash: string; signedXdr: string; status: string; receiptIds: number[] }

export async function blockedReservation(db: Queryable, ref: MilestoneRef): Promise<BlockedReservation | null> {
  const { rows: [action] } = await db.query<{ id: number; tx_hash: string | null; signed_xdr: string | null; status: string }>(
    `SELECT id, tx_hash, signed_xdr, status FROM escrow_actions WHERE escrow_id = $1 AND milestone_index = $2
     AND action = 'approve-and-release' AND status IN ('submitting', 'uncertain') ORDER BY id DESC LIMIT 1`, [ref.escrowId, ref.milestoneIndex]);
  if (action === undefined) return null;
  if (action.tx_hash === null || action.signed_xdr === null) throw new Error(`la acción ${action.id} no guardó tx_hash ni XDR: revisión manual`);
  const { rows } = await db.query<{ id: number }>(
    'SELECT id FROM execution_receipts WHERE escrow_id = $1 AND milestone_index = $2 AND reserved_at IS NOT NULL AND consumed_at IS NULL ORDER BY id',
    [ref.escrowId, ref.milestoneIndex]);
  return { actionId: action.id, txHash: action.tx_hash, signedXdr: action.signed_xdr, status: action.status, receiptIds: rows.map((row) => row.id) };
}
