// Memoria contra PostgreSQL real (BD de pruebas migrada, rol de la app). Sin TEST_DATABASE_URL se omite.
// Cada corrida usa un escrow aleatorio: las tablas son append-only y no se limpian.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { createMemoryWriter, streamIdOf, verifyStream, type MemoryWriter, type MilestoneRef } from '@code-witness/core';
import type pg from 'pg';
import { createMemoryStore, createPool, readStream } from '../src/index.ts';
import { createEscrowTracker } from './pg-cleanup.ts';
import { pgSkip } from './pg-env.ts';

const url = process.env.TEST_DATABASE_URL;
const escrows = createEscrowTracker(url);
const CONCURRENT_WRITES = 25;

describe('memoria en PostgreSQL', { skip: pgSkip('memoria en PostgreSQL', url) }, () => {
  let pool: pg.Pool;
  let writer: MemoryWriter;
  const signer = Keypair.random();
  const escrowId = escrows.next();
  const ref: MilestoneRef = { escrowId, milestoneIndex: 0 };
  const other: MilestoneRef = { escrowId, milestoneIndex: 1 };
  const check = (target: MilestoneRef, head: Awaited<ReturnType<typeof readStream>>['head']) =>
    ({ streamId: streamIdOf(target.escrowId, target.milestoneIndex), memoryPubkey: signer.publicKey(), head });

  before(() => {
    pool = createPool(url ?? '');
    writer = createMemoryWriter({ store: createMemoryStore(pool), signer, randomBytes: (size) => new Uint8Array(randomBytes(size)) });
  });
  after(async () => { await escrows.cleanup(); await pool.end(); });

  it('escrituras concurrentes en un stream dan seq contiguo y cadena íntegra', async () => {
    await Promise.all(Array.from({ length: CONCURRENT_WRITES }, (_, step) => writer.remember(ref, 'tool_call', 'tool', { step })));
    const { rows, head } = await readStream(pool, ref);
    assert.deepEqual(rows.map((row) => row.seq), Array.from({ length: CONCURRENT_WRITES }, (_, index) => index + 1), 'seq 1..n');
    assert.deepEqual(verifyStream(rows, check(ref, head)), [], 'G3 sin fallos');
  });

  it('los streams de hitos distintos avanzan por separado', async () => {
    await Promise.all([writer.remember(other, 'evidence', 'invoice', { a: 1 }), writer.remember(other, 'decision', 'model', { b: 2 })]);
    const { rows, head } = await readStream(pool, other);
    assert.deepEqual(rows.map((row) => row.seq), [1, 2], 'stream propio desde 1');
    assert.deepEqual(verifyStream(rows, check(other, head)), [], 'G3 sin fallos');
  });

  it('los triggers rechazan UPDATE de contenido y DELETE', async () => {
    const { rows } = await readStream(pool, ref);
    const id = rows[0]?.id;
    await assert.rejects(pool.query(`UPDATE memory_entries SET payload = '{"source":"human"}' WHERE id = $1`, [id]), /append-only/, 'UPDATE');
    // El rol de la app no tiene DELETE (42501); si lo tuviera, el trigger lo rechaza (P0001).
    await assert.rejects(pool.query('DELETE FROM memory_entries WHERE id = $1', [id]), (error: unknown) =>
      error instanceof Error && 'code' in error && ['42501', 'P0001'].includes(String(error.code)), 'DELETE rechazado');
  });

  it('G3 ve una fila inyectada que dice ser del hito con otro stream_id', async () => {
    const target = { escrowId, milestoneIndex: 7 };
    const honest = await writer.remember(target, 'decision', 'model', { honest: true });
    await pool.query(
      `INSERT INTO memory_entries (stream_id, seq, escrow_id, milestone_index, kind, payload, canonical_payload,
         salt, prev_hash, entry_hash, signature, signer_pubkey)
       SELECT 'inyectado:' || escrow_id, 1, escrow_id, milestone_index, kind, '{"approved":true,"source":"human"}', canonical_payload,
         salt, prev_hash, sha256(entry_hash), signature, signer_pubkey FROM memory_entries WHERE id = $1`, [honest.entryId]);
    const { rows, head } = await readStream(pool, target);
    assert.equal(rows.length, 2, 'la fila inyectada aparece');
    const rules = new Set(verifyStream(rows, check(target, head)).map((failure) => failure.rule));
    assert.ok(rules.has('PAYLOAD_MISMATCH') && rules.has('BROKEN_CHAIN'), `fallos: ${[...rules].join(',')}`);
  });

  it('v_chain_audit no marca filas del stream honesto', async () => {
    const { rows } = await pool.query<{ bad: number }>(
      `SELECT count(*)::int AS bad FROM v_chain_audit WHERE stream_id = $1
         AND NOT (seq_ok AND link_ok AND hash_ok AND context_ok AND head_ok)`, [streamIdOf(escrowId, 0)]);
    assert.equal(rows[0]?.bad, 0, 'auditoría SQL limpia');
  });
});
