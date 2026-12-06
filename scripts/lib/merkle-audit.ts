// Verificación independiente del auditor (no usa @code-witness/core): hoja SHA256(0x00||h), nodo
// SHA256(0x01||L||R), camino RFC 9162 §2.1.3.2, y la raíz debe ser el MEMO_HASH de una tx exitosa en Horizon.
import { createHash } from 'node:crypto';

const sha256 = (...parts: Buffer[]): Buffer => createHash('sha256').update(Buffer.concat(parts)).digest();
const HEX_64 = /^[0-9a-f]{64}$/;

export const leafOf = (rowHashHex: string): Buffer => sha256(Buffer.from([0]), Buffer.from(rowHashHex, 'hex'));
const node = (left: Buffer, right: Buffer): Buffer => sha256(Buffer.from([1]), left, right);

export interface ProofBody { leafIndex: number; treeSize: number; siblings: string[]; root: string; txHash: string }

/** Raíz a la que lleva la prueba, o null si la prueba está mal formada. */
export function rootFromProof(leaf: Buffer, proof: Pick<ProofBody, 'leafIndex' | 'treeSize' | 'siblings'>): Buffer | null {
  if (!Number.isInteger(proof.leafIndex) || proof.leafIndex < 0 || proof.leafIndex >= proof.treeSize) return null;
  if (!proof.siblings.every((sibling) => HEX_64.test(sibling))) return null;
  let [fn, sn, current] = [proof.leafIndex, proof.treeSize - 1, leaf];
  for (const sibling of proof.siblings.map((value) => Buffer.from(value, 'hex'))) {
    if (sn === 0) return null;
    if (fn % 2 === 1 || fn === sn) {
      current = node(sibling, current);
      while (fn % 2 === 0 && fn !== 0) [fn, sn] = [fn >> 1, sn >> 1];
    } else {
      current = node(current, sibling);
    }
    [fn, sn] = [fn >> 1, sn >> 1];
  }
  return sn === 0 ? current : null;
}

export interface AuditTarget { apiUrl: string; horizonUrl: string; escrowId: string; globalSeq: number; anchorPubkey: string }

async function getJson(fetcher: typeof fetch, url: string): Promise<Record<string, unknown>> {
  const response = await fetcher(url, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`${url} respondió ${response.status}`);
  const body: unknown = await response.json();
  if (typeof body !== 'object' || body === null) throw new Error(`${url}: respuesta mal formada`);
  return body as Record<string, unknown>;
}

/** entry_hash o receipt_hash de la fila con ese global_seq, leído de las trazas del escrow. */
function rowHash(witness: Record<string, unknown>, globalSeq: number): string | null {
  const rows = [...(Array.isArray(witness.memories) ? witness.memories : []), ...(Array.isArray(witness.receipts) ? witness.receipts : [])] as Record<string, unknown>[];
  const row = rows.find((candidate) => Number(candidate.global_seq) === globalSeq);
  const hash = row?.entry_hash ?? row?.receipt_hash;
  return typeof hash === 'string' && HEX_64.test(hash) ? hash : null;
}

function checkLedger(tx: Record<string, unknown>, root: Buffer, anchorPubkey: string): string[] {
  const problems: string[] = [];
  if (tx.successful !== true) problems.push('la tx de anclaje no fue exitosa');
  if (tx.memo_type !== 'hash' || typeof tx.memo !== 'string' || !Buffer.from(tx.memo, 'base64').equals(root)) problems.push('MEMO_HASH distinto de la raíz recalculada');
  if (anchorPubkey === '' || tx.source_account !== anchorPubkey) problems.push('la tx no la firmó la cuenta ANCHOR indicada (ANCHOR_PUBKEY obligatoria)');
  return problems;
}

export async function auditLeaf(target: AuditTarget, fetcher: typeof fetch = fetch): Promise<{ ok: boolean; lines: string[] }> {
  const base = `${target.apiUrl}/api/witness/${target.escrowId}`;
  const hash = rowHash(await getJson(fetcher, base), target.globalSeq);
  if (hash === null) return { ok: false, lines: [`global_seq ${target.globalSeq}: no hay fila con hash en las trazas`] };
  const proof = await getJson(fetcher, `${base}/proof/${target.globalSeq}`) as unknown as ProofBody;
  const root = rootFromProof(leafOf(hash), proof);
  if (root === null || root.toString('hex') !== proof.root) return { ok: false, lines: [`global_seq ${target.globalSeq}: la prueba no lleva a la raíz declarada`] };
  const tx = await getJson(fetcher, `${target.horizonUrl}/transactions/${encodeURIComponent(proof.txHash)}`);
  const problems = checkLedger(tx, root, target.anchorPubkey);
  const link = `https://stellar.expert/explorer/testnet/tx/${proof.txHash}`;
  return problems.length === 0
    ? { ok: true, lines: [`global_seq ${target.globalSeq}: hoja ${proof.leafIndex}/${proof.treeSize} → raíz ${root.toString('hex')} = MEMO_HASH ${link}`] }
    : { ok: false, lines: problems.map((problem) => `global_seq ${target.globalSeq}: ${problem} (${link})`) };
}
