// Lotes de anclaje en PostgreSQL (CLAUDE.md §9): el lote, sus hojas y la marca batch_id/leaf_index de
// cada fila se escriben en una transacción. Se omiten las filas que no recalculan su hash o su streamId.
import {
  entryHashOf, leafHash, receiptHashOf, rootOf, sameBytes, streamIdOf,
  type AnchorBatch, type AnchorStore, type StoredLeaf,
} from '@code-witness/core';
import type pg from 'pg';
import { inTransaction } from './memory.ts';

type Queryable = Pick<pg.PoolClient, 'query'>;
type SourceTable = 'memory_entries' | 'execution_receipts';

interface Candidate { table: SourceTable; rowId: number; globalSeq: number; hash: Uint8Array }

interface MemoryHashRow { id: number; global_seq: number; stream_id: string; escrow_id: string; milestone_index: number; prev_hash: Buffer; salt: Buffer; canonical_payload: Buffer; entry_hash: Buffer }
interface ReceiptHashRow { id: number; global_seq: number; salt: Buffer; canonical_payload: Buffer; signature: Buffer; receipt_hash: Buffer }

const MEMORY_COLUMNS = 'id, global_seq, stream_id, escrow_id, milestone_index, prev_hash, salt, canonical_payload, entry_hash';
const RECEIPT_COLUMNS = 'id, global_seq, salt, canonical_payload, signature, receipt_hash';

/** Hash de la memoria si se recalcula y su stream es el de su escrow e hito; si no, null. */
export function memoryHash(row: MemoryHashRow): Uint8Array | null {
  const intact = row.stream_id === streamIdOf(row.escrow_id, row.milestone_index)
    && sameBytes(entryHashOf(row.prev_hash, row.salt, row.canonical_payload), row.entry_hash);
  return intact ? new Uint8Array(row.entry_hash) : null;
}

export function receiptHash(row: ReceiptHashRow): Uint8Array | null {
  return sameBytes(receiptHashOf(row.salt, row.canonical_payload, row.signature), row.receipt_hash) ? new Uint8Array(row.receipt_hash) : null;
}

async function candidates(client: Queryable): Promise<Candidate[]> {
  const memories = await client.query<MemoryHashRow>(`SELECT ${MEMORY_COLUMNS} FROM memory_entries WHERE batch_id IS NULL FOR UPDATE`);
  const receipts = await client.query<ReceiptHashRow>(`SELECT ${RECEIPT_COLUMNS} FROM execution_receipts WHERE batch_id IS NULL FOR UPDATE`);
  const found: Candidate[] = [];
  memories.rows.forEach((row) => {
    const hash = memoryHash(row);
    if (hash !== null) found.push({ table: 'memory_entries', rowId: row.id, globalSeq: row.global_seq, hash });
  });
  receipts.rows.forEach((row) => {
    const hash = receiptHash(row);
    if (hash !== null) found.push({ table: 'execution_receipts', rowId: row.id, globalSeq: row.global_seq, hash });
  });
  return found.sort((a, b) => a.globalSeq - b.globalSeq);
}

async function insertLeaves(client: Queryable, batchId: number, rows: Candidate[], leaves: Uint8Array[]): Promise<void> {
  for (const [index, row] of rows.entries()) {
    await client.query(
      'INSERT INTO anchor_batch_leaves (batch_id, leaf_index, global_seq, source_table, row_id, leaf_hash) VALUES ($1, $2, $3, $4, $5, $6)',
      [batchId, index, row.globalSeq, row.table, row.rowId, Buffer.from(leaves[index] ?? new Uint8Array())]);
    await client.query(`UPDATE ${row.table} SET batch_id = $1, leaf_index = $2 WHERE id = $3`, [batchId, index, row.rowId]);
  }
}

async function createBatch(client: Queryable): Promise<AnchorBatch | null> {
  const rows = await candidates(client);
  if (rows.length === 0) return null;
  const leaves = rows.map((row) => leafHash(row.hash));
  const merkleRoot = rootOf(leaves);
  const { rows: [created] } = await client.query<{ id: number }>(
    "INSERT INTO anchor_batches (tree_size, merkle_root, status) VALUES ($1, $2, 'pending') RETURNING id", [rows.length, Buffer.from(merkleRoot)]);
  if (created === undefined) throw new Error('INSERT de lote sin fila devuelta');
  await insertLeaves(client, created.id, rows, leaves);
  return { id: created.id, merkleRoot, treeSize: rows.length, txHash: null, envelopeXdr: null };
}

interface BatchRow { id: number; merkle_root: Buffer; tree_size: number; tx_hash: string | null; envelope_xdr: string | null }

const toBatch = (row: BatchRow): AnchorBatch => ({
  id: row.id, merkleRoot: new Uint8Array(row.merkle_root), treeSize: row.tree_size, txHash: row.tx_hash, envelopeXdr: row.envelope_xdr,
});

export function createAnchorStore(pool: pg.Pool): AnchorStore {
  return {
    pendingBatch: async () => {
      const { rows: [row] } = await pool.query<BatchRow>("SELECT * FROM anchor_batches WHERE status = 'pending' ORDER BY id LIMIT 1");
      return row === undefined ? null : toBatch(row);
    },
    createBatch: () => inTransaction(pool, createBatch),
    saveSubmission: async (batchId, txHash, envelopeXdr) => {
      await pool.query('UPDATE anchor_batches SET tx_hash = $2, envelope_xdr = $3, last_error = NULL WHERE id = $1', [batchId, txHash, envelopeXdr]);
    },
    confirm: async (batchId, ledger) => {
      await pool.query("UPDATE anchor_batches SET status = 'confirmed', ledger = $2 WHERE id = $1", [batchId, ledger]);
    },
    recordError: async (batchId, message) => {
      await pool.query('UPDATE anchor_batches SET last_error = $2 WHERE id = $1', [batchId, message]);
    },
  };
}

interface LeafRow { leaf_index: number; leaf_hash: Buffer; global_seq: number; source_table: SourceTable; row_id: number }

async function rowHash(db: Queryable, leaf: LeafRow): Promise<Uint8Array | null> {
  if (leaf.source_table === 'memory_entries') {
    const { rows: [row] } = await db.query<MemoryHashRow>(`SELECT ${MEMORY_COLUMNS} FROM memory_entries WHERE id = $1 AND global_seq = $2`, [leaf.row_id, leaf.global_seq]);
    return row === undefined ? null : memoryHash(row);
  }
  const { rows: [row] } = await db.query<ReceiptHashRow>(`SELECT ${RECEIPT_COLUMNS} FROM execution_receipts WHERE id = $1 AND global_seq = $2`, [leaf.row_id, leaf.global_seq]);
  return row === undefined ? null : receiptHash(row);
}

/** Hojas de un lote con el hash recalculado desde la fila original, para checkBatch (G4). */
export async function readBatchLeaves(db: Queryable, batchId: number): Promise<StoredLeaf[]> {
  const { rows } = await db.query<LeafRow>('SELECT * FROM anchor_batch_leaves WHERE batch_id = $1 ORDER BY leaf_index', [batchId]);
  const leaves: StoredLeaf[] = [];
  for (const leaf of rows) {
    leaves.push({ leafIndex: leaf.leaf_index, leafHash: new Uint8Array(leaf.leaf_hash), globalSeq: leaf.global_seq, rowHash: await rowHash(db, leaf) });
  }
  return leaves;
}
