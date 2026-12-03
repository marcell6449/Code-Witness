// anchorNow() (CLAUDE.md §9): con mutex. Si hay un lote pending, se resuelve primero (consulta por
// tx_hash; se reenvía el mismo merkle_root solo si la tx falló o venció). Si no, se crea el lote con las
// filas sin batch_id, se guardan tx_hash y XDR antes de enviar y se marca confirmed al incluirse.
import { Networks, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import { sameBytes } from './chain.ts';
import { leafHash, rootOf } from './merkle.ts';

export interface AnchorBatch { id: number; merkleRoot: Uint8Array; treeSize: number; txHash: string | null; envelopeXdr: string | null }

export interface AnchorStore {
  pendingBatch(): Promise<AnchorBatch | null>;
  /** Crea lote y hojas en una transacción con las filas sin batch_id que recalculan su hash; null si no hay. */
  createBatch(): Promise<AnchorBatch | null>;
  saveSubmission(batchId: number, txHash: string, envelopeXdr: string): Promise<void>;
  confirm(batchId: number, ledger: number): Promise<void>;
  recordError(batchId: number, message: string): Promise<void>;
}

export type AnchorTxStatus = { status: 'SUCCESS'; ledger: number } | { status: 'FAILED' } | { status: 'NOT_FOUND' };

export interface AnchorChain {
  /** Pago de 1 stroop de ANCHOR a ANCHOR_SINK con Memo.hash(root), firmado; no lo envía. */
  build(merkleRoot: Uint8Array): Promise<{ txHash: string; envelopeXdr: string }>;
  send(envelopeXdr: string): Promise<void>;
  status(txHash: string): Promise<AnchorTxStatus>;
}

export type AnchorResult =
  | { status: 'confirmed'; merkleRoot: string; txHash: string }
  | { status: 'nothing_to_anchor' }
  | { status: 'failed'; code: 'ANCHOR_TX_FAILED' | 'ANCHOR_UNCONFIRMED' | 'ANCHOR_ERROR'; message: string };

export interface AnchorDeps {
  store: AnchorStore; chain: AnchorChain;
  nowSeconds: () => number; sleep: (ms: number) => Promise<void>;
  /** Espera máxima de confirmación (G4: 20 s). */
  confirmTimeoutMs: number; pollMs: number;
}

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');
const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function envelopeMaxTime(envelopeXdr: string): number {
  const tx = TransactionBuilder.fromXDR(envelopeXdr, Networks.TESTNET);
  if (!(tx instanceof Transaction) || tx.timeBounds === undefined) throw new Error('el XDR del anclaje no tiene maxTime');
  return Number(tx.timeBounds.maxTime);
}

async function waitFor(deps: AnchorDeps, txHash: string): Promise<AnchorTxStatus> {
  const attempts = Math.max(1, Math.ceil(deps.confirmTimeoutMs / deps.pollMs));
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const result = await deps.chain.status(txHash);
    if (result.status !== 'NOT_FOUND') return result;
    await deps.sleep(deps.pollMs);
  }
  return { status: 'NOT_FOUND' };
}

async function finish(deps: AnchorDeps, batch: AnchorBatch, txHash: string): Promise<AnchorResult> {
  const result = await waitFor(deps, txHash);
  if (result.status === 'SUCCESS') {
    await deps.store.confirm(batch.id, result.ledger);
    return { status: 'confirmed', merkleRoot: hex(batch.merkleRoot), txHash };
  }
  if (result.status === 'FAILED') {
    await deps.store.recordError(batch.id, `tx ${txHash} FAILED`);
    return { status: 'failed', code: 'ANCHOR_TX_FAILED', message: `la tx de anclaje ${txHash} falló` };
  }
  return { status: 'failed', code: 'ANCHOR_UNCONFIRMED', message: `tx ${txHash} sin confirmar: el lote ${batch.id} sigue pending` };
}

async function submit(deps: AnchorDeps, batch: AnchorBatch): Promise<AnchorResult> {
  const { txHash, envelopeXdr } = await deps.chain.build(batch.merkleRoot);
  await deps.store.saveSubmission(batch.id, txHash, envelopeXdr);
  await deps.chain.send(envelopeXdr);
  return finish(deps, batch, txHash);
}

/** Lote pending: SUCCESS → confirmar; FAILED, vencido o sin tx → reenviar el mismo root; si no, reenviar el mismo sobre. */
async function settle(deps: AnchorDeps, batch: AnchorBatch): Promise<AnchorResult> {
  if (batch.txHash === null || batch.envelopeXdr === null) return submit(deps, batch);
  const current = await deps.chain.status(batch.txHash);
  if (current.status === 'SUCCESS') {
    await deps.store.confirm(batch.id, current.ledger);
    return { status: 'confirmed', merkleRoot: hex(batch.merkleRoot), txHash: batch.txHash };
  }
  if (current.status === 'FAILED' || deps.nowSeconds() > envelopeMaxTime(batch.envelopeXdr)) return submit(deps, batch);
  await deps.chain.send(batch.envelopeXdr);
  return finish(deps, batch, batch.txHash);
}

async function anchorOnce(deps: AnchorDeps): Promise<AnchorResult> {
  const pending = await deps.store.pendingBatch();
  const settled = pending === null ? null : await settle(deps, pending);
  if (settled !== null && settled.status !== 'confirmed') return settled;
  const batch = await deps.store.createBatch();
  if (batch === null) return settled ?? { status: 'nothing_to_anchor' };
  return submit(deps, batch);
}

export interface Anchorer { anchorNow(): Promise<AnchorResult> }

export function createAnchorer(deps: AnchorDeps): Anchorer {
  let queue: Promise<unknown> = Promise.resolve();
  const anchorNow = async (): Promise<AnchorResult> => {
    try {
      return await anchorOnce(deps);
    } catch (error) {
      return { status: 'failed', code: 'ANCHOR_ERROR', message: reason(error) };
    }
  };
  return {
    anchorNow: () => {
      const run = queue.then(anchorNow);
      queue = run.catch(() => undefined);
      return run;
    },
  };
}

/** Hoja de un lote tal como quedó guardada, con el hash recalculado desde su fila original (null si falta). */
export interface StoredLeaf { leafIndex: number; leafHash: Uint8Array; rowHash: Uint8Array | null; globalSeq: number }

/** G4: el lote y sus hojas se recalculan desde las filas originales. Devuelve los motivos de discrepancia. */
export function checkBatch(batch: Pick<AnchorBatch, 'id' | 'merkleRoot' | 'treeSize'>, leaves: StoredLeaf[]): string[] {
  const ordered = [...leaves].sort((a, b) => a.leafIndex - b.leafIndex);
  const problems: string[] = [];
  const misplaced = ordered.some((leaf, index) => leaf.leafIndex !== index || (index > 0 && leaf.globalSeq <= (ordered[index - 1]?.globalSeq ?? 0)));
  if (ordered.length !== batch.treeSize || misplaced) {
    problems.push(`lote ${batch.id}: hojas incompletas o desordenadas`);
  }
  ordered.forEach((leaf) => {
    if (leaf.rowHash === null) problems.push(`lote ${batch.id}: falta la fila de global_seq ${leaf.globalSeq}`);
    else if (!sameBytes(leafHash(leaf.rowHash), leaf.leafHash)) problems.push(`lote ${batch.id}: la hoja ${leaf.leafIndex} no se recalcula`);
  });
  if (ordered.length > 0 && !sameBytes(rootOf(ordered.map((leaf) => leaf.leafHash)), batch.merkleRoot)) {
    problems.push(`lote ${batch.id}: la raíz no se recalcula`);
  }
  return problems;
}
