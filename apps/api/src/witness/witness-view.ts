// GET /api/witness/:escrowId y /proof/:globalSeq (packages/contracts). La prueba se recalcula aquí y se
// verifica contra la raíz antes de entregarla; el auditor la revisa por su cuenta contra el MEMO_HASH.
import type { ApiContract, EscrowView, SkillView } from '@code-witness/contracts';
import { parseSkillPolicy, proofOf, skillPolicyHash, verifyProof } from '@code-witness/core';
import type { ProofSource, WitnessRows } from '@code-witness/db';
import { ApiError } from '../errors.ts';

type Witness = ApiContract['GET /api/witness/:escrowId'];
type Proof = ApiContract['GET /api/witness/:escrowId/proof/:globalSeq'];

export interface WitnessViewDeps {
  getEscrow(escrowId: string): Promise<EscrowView>;
  readWitness(escrowId: string): Promise<WitnessRows>;
  readProofSource(globalSeq: number): Promise<ProofSource | null>;
  readSkill(): Promise<string>;
}

/** Solo informativo (la compuerta vuelve a leer el disco en G0). null si no se puede leer o interpretar. */
async function skillView(policy: WitnessRows['policy'], deps: WitnessViewDeps): Promise<SkillView | null> {
  try {
    const text = await deps.readSkill();
    return { highValueThreshold: parseSkillPolicy(text).high_value_threshold_usdc, matchesPolicy: policy?.['skill_policy_hash'] === skillPolicyHash(text) };
  } catch {
    return null;
  }
}

export async function witnessOf(escrowId: string, deps: WitnessViewDeps): Promise<Witness['out']> {
  const [escrow, rows] = await Promise.all([deps.getEscrow(escrowId), deps.readWitness(escrowId)]);
  return { escrow, skill: await skillView(rows.policy, deps), ...rows };
}

export async function proofFor(escrowId: string, globalSeq: number, deps: WitnessViewDeps): Promise<Proof['out']> {
  const source = await deps.readProofSource(globalSeq);
  if (source === null || source.escrowId !== escrowId) throw new ApiError('NOT_FOUND', 'la hoja no está en un lote confirmado de este escrow');
  const leaves = source.leaves.map((leaf) => new Uint8Array(leaf));
  const proof = proofOf(source.leafIndex, leaves);
  const leaf = leaves[source.leafIndex];
  if (leaf === undefined || proof.treeSize !== source.treeSize || !verifyProof(leaf, proof, source.root)) throw new ApiError('INTERNAL', 'el lote guardado no reproduce su raíz');
  return {
    leafIndex: proof.leafIndex, treeSize: proof.treeSize, siblings: proof.siblings.map((sibling) => Buffer.from(sibling).toString('hex')),
    root: source.root.toString('hex'), txHash: source.txHash,
  };
}
