// MemoryWriter (CLAUDE.md §10): una escritura por stream a la vez. La cabeza se bloquea dentro de la
// misma transacción en que se inserta la memoria y se mueve la cabeza (implementación en packages/db).
import type { Keypair } from '@stellar/stellar-sdk';
import { entryHashOf, memoryCanonical, signEntryHash, streamIdOf, type StreamHead } from './chain.ts';
import { withSource, type MemorySource } from './memory-source.ts';
import type { MemoryKind, MilestoneRef } from './types.ts';

export const SALT_BYTES = 32;
const MEMORY_KINDS: readonly MemoryKind[] = ['intent', 'tool_call', 'tool_output', 'decision', 'evidence'];

export interface NewMemoryRow {
  streamId: string; seq: number; escrowId: string; milestoneIndex: number; kind: MemoryKind;
  payload: Record<string, unknown>; canonicalPayload: Uint8Array; salt: Uint8Array;
  prevHash: Uint8Array; entryHash: Uint8Array; signature: Uint8Array; signerPubkey: string;
}

/** Operaciones dentro de una transacción: lockHead crea la cabeza si falta y la bloquea (FOR UPDATE). */
export interface MemoryTx {
  lockHead(streamId: string): Promise<StreamHead>;
  insert(row: NewMemoryRow): Promise<{ id: number; globalSeq: number }>;
  moveHead(streamId: string, head: StreamHead): Promise<void>;
}

export interface MemoryStore { transaction<T>(work: (tx: MemoryTx) => Promise<T>): Promise<T> }

export interface MemoryWriterDeps { store: MemoryStore; signer: Keypair; randomBytes: (size: number) => Uint8Array }

export class MemoryWriteError extends Error {
  constructor(readonly code: 'MEMORY_SOURCE_RESERVED' | 'MEMORY_SOURCE_INVALID' | 'MEMORY_KIND_INVALID' | 'MEMORY_SALT_INVALID', message: string) {
    super(message);
  }
}

export interface MemoryWriter {
  remember(ref: MilestoneRef, kind: MemoryKind, source: MemorySource, payload: Record<string, unknown>): Promise<{ entryId: number; globalSeq: number }>;
}

function sealedRow(deps: MemoryWriterDeps, ref: MilestoneRef, kind: MemoryKind, payload: Record<string, unknown>, head: StreamHead): NewMemoryRow {
  const streamId = streamIdOf(ref.escrowId, ref.milestoneIndex);
  const canonicalPayload = memoryCanonical(streamId, kind, payload);
  const salt = deps.randomBytes(SALT_BYTES);
  if (salt.length !== SALT_BYTES) throw new MemoryWriteError('MEMORY_SALT_INVALID', `el salt debe tener ${SALT_BYTES} bytes`);
  const entryHash = entryHashOf(head.lastHash, salt, canonicalPayload);
  return {
    streamId, seq: head.lastSeq + 1, escrowId: ref.escrowId, milestoneIndex: ref.milestoneIndex, kind, payload,
    canonicalPayload, salt, prevHash: head.lastHash, entryHash, signature: signEntryHash(entryHash, deps.signer),
    signerPubkey: deps.signer.publicKey(),
  };
}

export function createMemoryWriter(deps: MemoryWriterDeps): MemoryWriter {
  return {
    remember: async (ref, kind, source, payload) => {
      if (!MEMORY_KINDS.includes(kind)) throw new MemoryWriteError('MEMORY_KIND_INVALID', `kind no admitido: ${String(kind)}`);
      const sourced = withSource(payload, source);
      if (!sourced.ok) throw new MemoryWriteError(sourced.code, 'el origen lo fija quien llama, no el payload');
      return deps.store.transaction(async (tx) => {
        const row = sealedRow(deps, ref, kind, sourced.payload, await tx.lockHead(streamIdOf(ref.escrowId, ref.milestoneIndex)));
        const inserted = await tx.insert(row);
        await tx.moveHead(row.streamId, { lastSeq: row.seq, lastHash: row.entryHash });
        return { entryId: inserted.id, globalSeq: inserted.globalSeq };
      });
    },
  };
}
