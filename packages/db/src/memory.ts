// Memoria en PostgreSQL (CLAUDE.md §10): cabeza por stream con INSERT … ON CONFLICT DO NOTHING y
// SELECT … FOR UPDATE; la memoria y la nueva cabeza se escriben en la misma transacción.
import { streamIdOf, type MemoryEntry, type MemoryKind, type MemoryStore, type MemoryTx, type MilestoneRef, type NewMemoryRow, type StreamHead } from '@code-witness/core';
import type pg from 'pg';

type Queryable = Pick<pg.PoolClient, 'query'>;

const bytes = (value: Buffer): Uint8Array => new Uint8Array(value);

/** INSERT de una memoria ya sellada. Sin mover la cabeza: solo el writer (en su transacción) o el ataque 5b. */
export async function insertMemoryRow(client: Queryable, row: NewMemoryRow): Promise<{ id: number; globalSeq: number }> {
  const { rows } = await client.query<{ id: number; global_seq: number }>(
    `INSERT INTO memory_entries (stream_id, seq, escrow_id, milestone_index, kind, payload, canonical_payload,
       salt, prev_hash, entry_hash, signature, signer_pubkey)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id, global_seq`,
    [row.streamId, row.seq, row.escrowId, row.milestoneIndex, row.kind, JSON.stringify(row.payload),
      Buffer.from(row.canonicalPayload), Buffer.from(row.salt), Buffer.from(row.prevHash), Buffer.from(row.entryHash),
      Buffer.from(row.signature), row.signerPubkey]);
  const [inserted] = rows;
  if (inserted === undefined) throw new Error('INSERT de memoria sin fila devuelta');
  return { id: inserted.id, globalSeq: inserted.global_seq };
}

function memoryTx(client: Queryable): MemoryTx {
  return {
    lockHead: async (streamId) => {
      await client.query('INSERT INTO chain_head (stream_id) VALUES ($1) ON CONFLICT DO NOTHING', [streamId]);
      const { rows } = await client.query<{ last_seq: number; last_hash: Buffer }>(
        'SELECT last_seq, last_hash FROM chain_head WHERE stream_id = $1 FOR UPDATE', [streamId]);
      const [head] = rows;
      if (head === undefined) throw new Error(`chain_head no encontrada para ${streamId}`);
      return { lastSeq: head.last_seq, lastHash: bytes(head.last_hash) };
    },
    insert: (row: NewMemoryRow) => insertMemoryRow(client, row),
    moveHead: async (streamId, head) => {
      await client.query('UPDATE chain_head SET last_seq = $2, last_hash = $3 WHERE stream_id = $1', [streamId, head.lastSeq, Buffer.from(head.lastHash)]);
    },
  };
}

/** Ejecuta el trabajo en una transacción propia; ROLLBACK ante cualquier fallo. */
export async function inTransaction<T>(pool: pg.Pool, work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export function createMemoryStore(pool: pg.Pool): MemoryStore {
  return { transaction: (work) => inTransaction(pool, (client) => work(memoryTx(client))) };
}

interface MemoryRow {
  id: number; stream_id: string; seq: number; global_seq: number; escrow_id: string; milestone_index: number;
  kind: MemoryKind; payload: Record<string, unknown>; canonical_payload: Buffer; salt: Buffer; prev_hash: Buffer;
  entry_hash: Buffer; signature: Buffer; signer_pubkey: string; batch_id: number | null; leaf_index: number | null; created_at: Date;
}

export const toMemoryEntry = (row: MemoryRow): MemoryEntry => ({
  id: row.id, streamId: row.stream_id, seq: row.seq, globalSeq: row.global_seq, escrowId: row.escrow_id,
  milestoneIndex: row.milestone_index, kind: row.kind, payload: row.payload, canonicalPayload: bytes(row.canonical_payload),
  salt: bytes(row.salt), prevHash: bytes(row.prev_hash), entryHash: bytes(row.entry_hash), signature: bytes(row.signature),
  signerPubkey: row.signer_pubkey, batchId: row.batch_id, leafIndex: row.leaf_index, createdAt: row.created_at,
});

/** Memorias del stream del hito, también las que dicen ser del hito con otro stream_id, y su cabeza (G3). */
export async function readStream(db: Queryable, ref: MilestoneRef): Promise<{ rows: MemoryEntry[]; head: StreamHead | null }> {
  const streamId = streamIdOf(ref.escrowId, ref.milestoneIndex);
  const memories = await db.query<MemoryRow>(
    'SELECT * FROM memory_entries WHERE stream_id = $1 OR (escrow_id = $2 AND milestone_index = $3) ORDER BY seq, id',
    [streamId, ref.escrowId, ref.milestoneIndex]);
  const heads = await db.query<{ last_seq: number; last_hash: Buffer }>('SELECT last_seq, last_hash FROM chain_head WHERE stream_id = $1', [streamId]);
  const [head] = heads.rows;
  return {
    rows: memories.rows.map(toMemoryEntry),
    head: head === undefined ? null : { lastSeq: head.last_seq, lastHash: bytes(head.last_hash) },
  };
}
