// Trazas para la UI y el auditor (GET /api/witness/:escrowId y /proof/:globalSeq). Bytes en hex.
import type pg from 'pg';

type Queryable = Pick<pg.Pool, 'query'>;
type Row = Record<string, unknown>;

/** BYTEA → hex para JSON. */
export function toJsonRow(row: Row): Row {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Buffer.isBuffer(value) ? value.toString('hex') : value]));
}

export interface WitnessRows { policy: Row | null; memories: Row[]; receipts: Row[]; audits: Row[]; anchors: Row[] }

export async function readWitness(db: Queryable, escrowId: string): Promise<WitnessRows> {
  const [policy, memories, receipts, audits, anchors] = await Promise.all([
    db.query('SELECT id, skill_id, skill_policy_hash, treasury_account, control_pubkey, issued_at FROM skill_policies WHERE escrow_id = $1 AND active', [escrowId]),
    db.query('SELECT id, stream_id, seq, global_seq, milestone_index, kind, payload, entry_hash, prev_hash, signer_pubkey, batch_id, leaf_index, created_at FROM memory_entries WHERE escrow_id = $1 ORDER BY global_seq', [escrowId]),
    db.query('SELECT id, global_seq, kind, milestone_index, result, payload, receipt_hash, issuer_pubkey, issued_at, expires_at, reserved_at, consumed_at, batch_id, leaf_index FROM execution_receipts WHERE escrow_id = $1 ORDER BY global_seq', [escrowId]),
    db.query('SELECT id, at, action, entry_ids, result, failures, milestone_index, merkle_root FROM audit_logs WHERE escrow_id = $1 ORDER BY id', [escrowId]),
    db.query(`SELECT DISTINCT b.id, b.merkle_root, b.tree_size, b.status, b.tx_hash, b.ledger, b.created_at FROM anchor_batches b
      JOIN anchor_batch_leaves l ON l.batch_id = b.id
      LEFT JOIN memory_entries m ON l.source_table = 'memory_entries' AND m.id = l.row_id
      LEFT JOIN execution_receipts r ON l.source_table = 'execution_receipts' AND r.id = l.row_id
      WHERE m.escrow_id = $1 OR r.escrow_id = $1 ORDER BY b.id`, [escrowId]),
  ]);
  const [active] = policy.rows;
  return { policy: active === undefined ? null : toJsonRow(active), memories: memories.rows.map(toJsonRow), receipts: receipts.rows.map(toJsonRow), audits: audits.rows.map(toJsonRow), anchors: anchors.rows.map(toJsonRow) };
}

export interface ProofSource { escrowId: string; leaves: Buffer[]; leafIndex: number; treeSize: number; root: Buffer; txHash: string }

/** Lote confirmado que contiene la hoja y a qué escrow pertenece su fila; null si no está anclada. */
export async function readProofSource(db: Queryable, globalSeq: number): Promise<ProofSource | null> {
  const { rows: [leaf] } = await db.query<{ batch_id: number; leaf_index: number; tree_size: number; merkle_root: Buffer; tx_hash: string | null; status: string; escrow_id: string | null }>(
    `SELECT l.batch_id, l.leaf_index, b.tree_size, b.merkle_root, b.tx_hash, b.status, COALESCE(m.escrow_id, r.escrow_id) AS escrow_id
     FROM anchor_batch_leaves l JOIN anchor_batches b ON b.id = l.batch_id
     LEFT JOIN memory_entries m ON l.source_table = 'memory_entries' AND m.id = l.row_id
     LEFT JOIN execution_receipts r ON l.source_table = 'execution_receipts' AND r.id = l.row_id
     WHERE l.global_seq = $1`, [globalSeq]);
  if (leaf === undefined || leaf.status !== 'confirmed' || leaf.tx_hash === null || leaf.escrow_id === null) return null;
  const { rows } = await db.query<{ leaf_hash: Buffer }>('SELECT leaf_hash FROM anchor_batch_leaves WHERE batch_id = $1 ORDER BY leaf_index', [leaf.batch_id]);
  return { escrowId: leaf.escrow_id, leaves: rows.map((row) => row.leaf_hash), leafIndex: leaf.leaf_index, treeSize: leaf.tree_size, root: leaf.merkle_root, txHash: leaf.tx_hash };
}
