// Memoria encadenada (CLAUDE.md §10) y su verificación completa por stream (G3, §7).
// Sin node:crypto: SHA-256 y Ed25519 del SDK de Stellar, para que corra también en el navegador.
import { Keypair, hash } from '@stellar/stellar-sdk';
import { canonicalBytes } from './canonical.ts';
import { sourceOf } from './memory-source.ts';
import { SIGN_DOMAINS, type GateFailure, type MemoryEntry, type MemoryKind } from './types.ts';

export const HASH_BYTES = 32;
export const ZERO_HASH = new Uint8Array(HASH_BYTES);

export const streamIdOf = (escrowId: string, milestoneIndex: number): string => `${escrowId}:m${milestoneIndex}`;

export const sha256 = (...parts: Uint8Array[]): Uint8Array => new Uint8Array(hash(Buffer.concat(parts.map((part) => Buffer.from(part)))));

export const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => Buffer.from(a).equals(Buffer.from(b));

export const memoryCanonical = (streamId: string, kind: MemoryKind, payload: Record<string, unknown>): Uint8Array =>
  canonicalBytes({ domain: SIGN_DOMAINS.MEMORY, streamId, kind, payload });

export const entryHashOf = (prevHash: Uint8Array, salt: Uint8Array, canonical: Uint8Array): Uint8Array => sha256(prevHash, salt, canonical);

/** Firma Ed25519 de entry_hash con la llave MEMORY_SIGNING. */
export const signEntryHash = (entryHash: Uint8Array, signer: Keypair): Uint8Array => new Uint8Array(signer.sign(Buffer.from(entryHash)));

export function validSignature(pubkey: string, message: Uint8Array, signature: Uint8Array): boolean {
  try {
    return Keypair.fromPublicKey(pubkey).verify(Buffer.from(message), Buffer.from(signature));
  } catch {
    return false;
  }
}

/** receipt_hash = SHA256(salt32 || canonical_payload || signature) (§10). */
export const receiptHashOf = (salt: Uint8Array, canonical: Uint8Array, signature: Uint8Array): Uint8Array => sha256(salt, canonical, signature);

export interface StreamHead { lastSeq: number; lastHash: Uint8Array }

export interface StreamCheck {
  streamId: string;
  memoryPubkey: string;
  head: StreamHead | null;
  citedEntryIds?: number[];
}

type Failure = (rule: GateFailure['rule'], detail: string, entryId?: number) => void;

function checkContent(row: MemoryEntry, streamId: string, fail: Failure): void {
  if (row.streamId !== streamId || row.streamId !== streamIdOf(row.escrowId, row.milestoneIndex)) {
    fail('PAYLOAD_MISMATCH', 'la memoria no pertenece al stream del hito', row.id);
  }
  let canonical: Uint8Array | null = null;
  try {
    canonical = memoryCanonical(row.streamId, row.kind, row.payload);
  } catch {
    canonical = null;
  }
  if (canonical === null || !sameBytes(canonical, row.canonicalPayload)) fail('PAYLOAD_MISMATCH', 'payload, kind o stream distintos del canónico firmado', row.id);
  if (sourceOf(row.payload) === null) fail('PAYLOAD_MISMATCH', 'payload.source ausente o inválido', row.id);
}

function checkSeal(row: MemoryEntry, memoryPubkey: string, fail: Failure): void {
  if (!sameBytes(entryHashOf(row.prevHash, row.salt, row.canonicalPayload), row.entryHash)) fail('INVALID_HASH', 'entry_hash no se recalcula', row.id);
  if (row.signerPubkey !== memoryPubkey) {
    fail('UNKNOWN_ISSUER', 'firmada por una llave distinta de MEMORY_SIGNING', row.id);
  } else if (!validSignature(memoryPubkey, row.entryHash, row.signature)) {
    fail('INVALID_SIG', 'firma de entry_hash inválida', row.id);
  }
}

function checkLinks(rows: MemoryEntry[], head: StreamHead | null, fail: Failure): void {
  let previous: Uint8Array = ZERO_HASH;
  rows.forEach((row, index) => {
    if (row.seq !== index + 1) fail('BROKEN_CHAIN', `seq ${row.seq} donde se esperaba ${index + 1}`, row.id);
    if (!sameBytes(row.prevHash, previous)) fail('BROKEN_CHAIN', 'prev_hash no enlaza con la memoria anterior', row.id);
    previous = row.entryHash;
  });
  const last = rows.at(-1);
  const headMatches = last === undefined
    ? head === null || head.lastSeq === 0
    : head !== null && head.lastSeq === last.seq && sameBytes(head.lastHash, last.entryHash);
  if (!headMatches) fail('BROKEN_CHAIN', 'chain_head no coincide con la última memoria del stream', last?.id);
}

function checkCitations(rows: MemoryEntry[], cited: number[], fail: Failure): void {
  const own = new Set(rows.map((row) => row.id));
  cited.filter((id) => !own.has(id)).forEach((id) => fail('BROKEN_CHAIN', 'la memoria citada no pertenece al stream del hito', id));
}

/** G3 sobre todas las memorias del stream, ordenadas por seq. Acumula todos los fallos. */
export function verifyStream(rows: MemoryEntry[], check: StreamCheck): GateFailure[] {
  const failures: GateFailure[] = [];
  const fail: Failure = (rule, detail, entryId) => failures.push(entryId === undefined ? { rule, detail } : { rule, detail, entryId });
  const ordered = [...rows].sort((a, b) => a.seq - b.seq);
  ordered.forEach((row) => {
    checkContent(row, check.streamId, fail);
    checkSeal(row, check.memoryPubkey, fail);
  });
  checkLinks(ordered, check.head, fail);
  checkCitations(ordered, check.citedEntryIds ?? [], fail);
  return failures;
}
