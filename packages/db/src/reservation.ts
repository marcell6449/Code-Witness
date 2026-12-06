// Reserva bloqueada de un hito (CLAUDE.md §7 G5) para scripts/resolve-reservation.ts: la última acción de
// pago sin resultado definitivo y los recibos reservados sin consumir.
import type { MilestoneRef } from '@code-witness/core';
import type pg from 'pg';
import { inTransaction } from './memory.ts';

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

/** Reserva sin ninguna acción de pago en curso: el proceso cayó o recordAction falló antes de enviar. */
export interface OrphanReservation { token: string; reservedAtSeconds: number; receiptIds: number[] }

const PENDING_PAYMENT = `SELECT 1 FROM escrow_actions WHERE escrow_id = $1 AND milestone_index = $2
  AND action = 'approve-and-release' AND status IN ('submitting', 'uncertain')`;

async function readOrphan(db: Queryable, ref: MilestoneRef, lock: '' | 'FOR UPDATE'): Promise<OrphanReservation | null> {
  const params = [ref.escrowId, ref.milestoneIndex];
  const { rows: [nonce] } = await db.query<{ token: string; at: string }>(
    `SELECT reserved_at::text AS token, floor(extract(epoch FROM reserved_at)) AS at FROM milestone_nonces
     WHERE escrow_id = $1 AND milestone_index = $2 AND reserved_at IS NOT NULL AND consumed_at IS NULL ${lock}`, params);
  if (nonce === undefined || (await db.query(PENDING_PAYMENT, params)).rows.length > 0) return null;
  const { rows } = await db.query<{ id: number }>(
    'SELECT id FROM execution_receipts WHERE escrow_id = $1 AND milestone_index = $2 AND reserved_at IS NOT NULL AND consumed_at IS NULL ORDER BY id', params);
  return { token: nonce.token, reservedAtSeconds: Number(nonce.at), receiptIds: rows.map((row) => row.id) };
}

export function orphanReservation(db: Queryable, ref: MilestoneRef): Promise<OrphanReservation | null> {
  return readOrphan(db, ref, '');
}

/** Hashes ya registrados que explican una tx de AGENT; los pagos de este mismo hito no explican nada. */
export async function recordedTxHashes(db: Queryable, ref: MilestoneRef): Promise<Set<string>> {
  const { rows } = await db.query<{ tx_hash: string }>(
    `SELECT tx_hash FROM escrow_actions WHERE tx_hash IS NOT NULL
     AND NOT (escrow_id = $1 AND milestone_index = $2 AND action = 'approve-and-release')`, [ref.escrowId, ref.milestoneIndex]);
  return new Set(rows.map((row) => row.tx_hash));
}

const SETTLE = { release: 'reserved_at = NULL', consume: 'consumed_at = now()' } as const;

/** Libera o consume la huérfana solo si sigue siendo la misma reserva y no apareció una acción; si no, false. */
export function settleOrphan(pool: pg.Pool, ref: MilestoneRef, seen: OrphanReservation, outcome: keyof typeof SETTLE): Promise<boolean> {
  return inTransaction(pool, async (client) => {
    const current = await readOrphan(client, ref, 'FOR UPDATE');
    if (current === null || current.token !== seen.token) return false;
    await client.query(`UPDATE execution_receipts SET ${SETTLE[outcome]} WHERE id = ANY($1::bigint[]) AND consumed_at IS NULL`, [current.receiptIds]);
    await client.query(`UPDATE milestone_nonces SET ${SETTLE[outcome]} WHERE escrow_id = $1 AND milestone_index = $2 AND consumed_at IS NULL`,
      [ref.escrowId, ref.milestoneIndex]);
    return true;
  });
}
