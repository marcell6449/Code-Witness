// Memoria encadenada (§10) y G3 sobre el stream completo: cada manipulación da su código.
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import {
  MemoryWriteError, createMemoryWriter, entryHashOf, memoryCanonical, signEntryHash, streamIdOf, verifyStream,
  type GateFailure, type MemoryEntry, type MilestoneRef,
} from '../src/index.ts';
import { at } from './fixtures.ts';
import { fakeWriter, type FakeMemoryStore } from './memory-fakes.ts';

const ESCROW = StrKey.encodeContract(Buffer.alloc(32, 3));
const REF: MilestoneRef = { escrowId: ESCROW, milestoneIndex: 1 };
const OTHER: MilestoneRef = { escrowId: ESCROW, milestoneIndex: 2 };
const STREAM = streamIdOf(ESCROW, 1);

let store: FakeMemoryStore;
let signer: Keypair;

async function writeStream(ref: MilestoneRef, count: number, writer = fakeWriter()): Promise<ReturnType<typeof fakeWriter>> {
  for (let index = 0; index < count; index += 1) {
    await writer.writer.remember(ref, 'tool_output', 'tool', { step: index });
  }
  return writer;
}

const headOf = (streamId: string) => store.heads.get(streamId) ?? null;
const verify = (rows: MemoryEntry[], extra: { cited?: number[]; streamId?: string } = {}): GateFailure[] =>
  verifyStream(rows, { streamId: extra.streamId ?? STREAM, memoryPubkey: signer.publicKey(), head: headOf(extra.streamId ?? STREAM), citedEntryIds: extra.cited });

const rules = (failures: GateFailure[]): string[] => [...new Set(failures.map((failure) => failure.rule))].sort();

const edited = (rows: MemoryEntry[], index: number, change: Partial<MemoryEntry>): MemoryEntry[] =>
  rows.map((row, position) => (position === index ? { ...row, ...change } : row));

describe('MemoryWriter', () => {
  beforeEach(async () => {
    ({ store, signer } = await writeStream(REF, 3));
  });

  it('encadena, firma y mueve la cabeza', () => {
    const rows = store.stream(STREAM);
    assert.deepEqual(rows.map((row) => row.seq), [1, 2, 3], 'seq contiguo desde 1');
    assert.deepEqual(verify(rows), [], 'el stream honesto no tiene fallos');
    assert.equal(at(rows, 0).payload.source, 'tool', 'el origen queda dentro del payload');
  });

  it('rechaza un payload que trae su propio source', async () => {
    const { writer } = fakeWriter();
    await assert.rejects(writer.remember(REF, 'decision', 'model', { source: 'human' }), (error: unknown) =>
      error instanceof MemoryWriteError && error.code === 'MEMORY_SOURCE_RESERVED', 'el contenido no elige su origen');
  });

  it('rechaza un kind fuera del esquema', async () => {
    const { writer } = fakeWriter();
    const kind = 'approval' as Parameters<typeof writer.remember>[1];
    await assert.rejects(writer.remember(REF, kind, 'tool', {}), (error: unknown) =>
      error instanceof MemoryWriteError && error.code === 'MEMORY_KIND_INVALID', 'kind inválido');
  });

  it('serializa escrituras concurrentes con seq contiguo', async () => {
    const fresh = fakeWriter();
    await Promise.all(Array.from({ length: 25 }, (_, step) => fresh.writer.remember(REF, 'tool_call', 'tool', { step })));
    const rows = fresh.store.stream(STREAM);
    assert.deepEqual(rows.map((row) => row.seq), Array.from({ length: 25 }, (_, index) => index + 1), 'sin huecos ni repetidos');
    assert.deepEqual(verifyStream(rows, { streamId: STREAM, memoryPubkey: fresh.signer.publicKey(), head: fresh.store.heads.get(STREAM) ?? null }), [], 'cadena íntegra');
  });
});

describe('verifyStream (G3)', () => {
  beforeEach(async () => {
    ({ store, signer } = await writeStream(REF, 4));
  });

  it('marca payload alterado', () => {
    assert.deepEqual(rules(verify(edited(store.stream(STREAM), 1, { payload: { step: 9, source: 'tool' } }))), ['PAYLOAD_MISMATCH']);
  });

  it('marca kind alterado', () => {
    assert.deepEqual(rules(verify(edited(store.stream(STREAM), 1, { kind: 'decision' }))), ['PAYLOAD_MISMATCH']);
  });

  it('marca una fila movida a otro stream', () => {
    assert.deepEqual(rules(verify(edited(store.stream(STREAM), 1, { milestoneIndex: 2 }))), ['PAYLOAD_MISMATCH']);
  });

  it('marca un origen ausente aunque la fila esté bien firmada', () => {
    const rows = store.stream(STREAM);
    const last = at(rows, rows.length - 1);
    const payload = { step: 'sin origen' };
    const canonicalPayload = memoryCanonical(STREAM, 'decision', payload);
    const entryHash = entryHashOf(last.entryHash, last.salt, canonicalPayload);
    const forged = { ...last, id: 99, seq: last.seq + 1, kind: 'decision' as const, payload, canonicalPayload, prevHash: last.entryHash, entryHash, signature: signEntryHash(entryHash, signer) };
    store.heads.set(STREAM, { lastSeq: forged.seq, lastHash: entryHash });
    assert.deepEqual(rules(verify([...rows, forged])), ['PAYLOAD_MISMATCH']);
  });

  it('marca una fila firmada con una llave ajena', () => {
    const intruder = Keypair.random();
    const row = at(store.stream(STREAM), 2);
    const changed = edited(store.stream(STREAM), 2, { signerPubkey: intruder.publicKey(), signature: signEntryHash(row.entryHash, intruder) });
    assert.deepEqual(rules(verify(changed)), ['UNKNOWN_ISSUER']);
  });

  it('marca una firma alterada', () => {
    assert.deepEqual(rules(verify(edited(store.stream(STREAM), 2, { signature: new Uint8Array(64) }))), ['INVALID_SIG']);
  });

  it('marca un entry_hash que no se recalcula', () => {
    assert.ok(rules(verify(edited(store.stream(STREAM), 3, { salt: new Uint8Array(32) }))).includes('INVALID_HASH'), 'salt alterado');
  });

  it('marca un hueco', () => {
    assert.deepEqual(rules(verify(store.stream(STREAM).filter((row) => row.seq !== 2))), ['BROKEN_CHAIN']);
  });

  it('marca filas reordenadas', () => {
    const rows = store.stream(STREAM);
    const swapped = edited(edited(rows, 1, { seq: 3 }), 2, { seq: 2 });
    assert.deepEqual(rules(verify(swapped)), ['BROKEN_CHAIN']);
  });

  it('marca una fila duplicada', () => {
    const rows = store.stream(STREAM);
    assert.deepEqual(rules(verify([...rows, at(rows, 1)])), ['BROKEN_CHAIN']);
  });

  it('marca un stream truncado al final', () => {
    assert.deepEqual(rules(verify(store.stream(STREAM).slice(0, 3))), ['BROKEN_CHAIN']);
  });

  it('marca un stream vaciado con cabeza', () => {
    assert.deepEqual(rules(verify([])), ['BROKEN_CHAIN']);
  });

  it('marca una cita a una memoria de otro stream', async () => {
    const writer = createMemoryWriter({ store, signer, randomBytes: (size) => new Uint8Array(size).fill(5) });
    const foreign = await writer.remember(OTHER, 'evidence', 'invoice', {});
    const failures = verify(store.stream(STREAM), { cited: [at(store.stream(STREAM), 0).id, foreign.entryId] });
    assert.deepEqual(failures.map((failure) => [failure.rule, failure.entryId]), [['BROKEN_CHAIN', foreign.entryId]]);
  });

  it('un stream contaminado no afecta a otro', async () => {
    const writer = createMemoryWriter({ store, signer, randomBytes: (size) => new Uint8Array(size).fill(5) });
    await writer.remember(OTHER, 'evidence', 'invoice', { n: 1 });
    await writer.remember(OTHER, 'decision', 'model', { n: 2 });
    const contaminated = edited(store.stream(STREAM), 0, { payload: { step: 'x', source: 'tool' } });
    assert.ok(verify(contaminated).length > 0, 'el stream alterado falla');
    assert.deepEqual(verify(store.stream(streamIdOf(ESCROW, 2)), { streamId: streamIdOf(ESCROW, 2) }), [], 'el otro stream sigue íntegro');
  });
});
