// G4 (CLAUDE.md §7): lo citado o usado está en un lote confirmado (si no, anchorNow() una vez), su prueba
// Merkle es válida, la raíz es el MEMO_HASH de una tx exitosa de ANCHOR_PUBKEY y las últimas 200 tx de
// anclaje tienen su lote, que se recalcula desde las filas originales.
import type { AnchorBatch, AnchorResult, StoredLeaf } from './anchor.ts';
import { checkBatch } from './anchor.ts';
import type { AnchorHistory, AnchorTxView } from './anchor-horizon.ts';
import type { Fail } from './gate-checks.ts';
import { leafHash, proofOf, verifyProof } from './merkle.ts';

export interface LocatedBatch { batch: AnchorBatch & { status: 'pending' | 'confirmed' }; leaves: StoredLeaf[] }

export interface GateAnchorDeps {
  anchorPubkey: string;
  anchorNow(): Promise<AnchorResult>;
  /** Lote que contiene la hoja de cada global_seq, con sus hojas recalculadas desde las filas. */
  locate(globalSeqs: number[]): Promise<Map<number, LocatedBatch>>;
  batchByRoot(rootHex: string): Promise<LocatedBatch | null>;
  anchorTx(txHash: string): Promise<AnchorTxView | null>;
  recentAnchors(): Promise<AnchorHistory>;
}

export interface AnchoredItem { globalSeq: number; entryId: number }

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

async function locateConfirmed(items: AnchoredItem[], deps: GateAnchorDeps): Promise<Map<number, LocatedBatch>> {
  const seqs = items.map((item) => item.globalSeq);
  const first = await deps.locate(seqs);
  const missing = seqs.some((seq) => first.get(seq)?.batch.status !== 'confirmed');
  if (!missing) return first;
  await deps.anchorNow(); // un fallo del anclaje no cambia el resultado: lo que siga sin confirmar falla abajo
  return deps.locate(seqs);
}

async function batchProblems(located: LocatedBatch, deps: GateAnchorDeps): Promise<string[]> {
  const { batch, leaves } = located;
  const problems = checkBatch(batch, leaves);
  const tx = batch.txHash === null ? null : await deps.anchorTx(batch.txHash);
  const anchored = tx !== null && tx.successful && tx.source === deps.anchorPubkey && tx.memoHashHex === hex(batch.merkleRoot);
  return anchored ? problems : [...problems, `lote ${batch.id}: su raíz no es el MEMO_HASH de una tx exitosa de ANCHOR`];
}

function itemProved(item: AnchoredItem, located: LocatedBatch): boolean {
  const leaf = located.leaves.find((candidate) => candidate.globalSeq === item.globalSeq);
  if (leaf === undefined || leaf.rowHash === null) return false;
  const proof = proofOf(leaf.leafIndex, located.leaves.map((candidate) => candidate.leafHash));
  return proof.treeSize === located.batch.treeSize && verifyProof(leafHash(leaf.rowHash), proof, located.batch.merkleRoot);
}

async function checkHistory(deps: GateAnchorDeps, checked: Set<number>, fail: Fail): Promise<void> {
  const history = await deps.recentAnchors();
  if (!history.complete) fail('ANCHOR_MISMATCH', 'no se pudo revisar el historial completo de anclajes');
  for (const tx of history.txs) {
    const located = tx.memoHashHex === null ? null : await deps.batchByRoot(tx.memoHashHex);
    if (located === null) {
      fail('ANCHOR_MISMATCH', `la tx de anclaje ${tx.txHash} no tiene su lote en anchor_batches`);
    } else if (!checked.has(located.batch.id)) {
      checked.add(located.batch.id);
      checkBatch(located.batch, located.leaves).forEach((problem) => fail('ANCHOR_MISMATCH', problem));
    }
  }
}

/** G4. Devuelve el lote del último elemento verificado (raíz y tx para la respuesta y el log). */
export async function checkAnchors(items: AnchoredItem[], deps: GateAnchorDeps, fail: Fail): Promise<{ merkleRootHex?: string; anchorTxHash?: string }> {
  const located = await locateConfirmed(items, deps);
  const checked = new Set<number>();
  let last: LocatedBatch | undefined;
  for (const item of items) {
    const found = located.get(item.globalSeq);
    if (found === undefined || found.batch.status !== 'confirmed') {
      fail('NOT_ANCHORED', 'no está en un lote confirmado', item.entryId);
      continue;
    }
    if (!checked.has(found.batch.id)) {
      checked.add(found.batch.id);
      (await batchProblems(found, deps)).forEach((problem) => fail('ANCHOR_MISMATCH', problem, item.entryId));
    }
    if (!itemProved(item, found)) fail('ANCHOR_MISMATCH', 'la prueba Merkle no lleva a la raíz anclada', item.entryId);
    last = found;
  }
  await checkHistory(deps, checked, fail);
  return last === undefined ? {} : { merkleRootHex: hex(last.batch.merkleRoot), anchorTxHash: last.batch.txHash ?? undefined };
}
