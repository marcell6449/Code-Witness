// Respuestas simuladas de apps/api con la forma que entrega hoy (packages/contracts y packages/db/witness.ts).
import type { MilestoneView, RunGate } from '@code-witness/contracts';

export const ESCROW = 'CDQNKDVHEEL5PWHYEUJTT7JNNDPDMWVTXPANNAKBZHNE7OC7ZLR3JB5W';
export const TREASURY = `G${'A'.repeat(55)}`;
export const AGENT = `G${'B'.repeat(55)}`;
export const HASH = 'ab'.repeat(32);
export const ROOT = 'cd'.repeat(32);
export const TX = 'ef'.repeat(32);

export function milestone(index: number, change: Partial<MilestoneView> = {}): MilestoneView {
  const high = index === 2;
  return {
    index, amount: high ? '0.4000000' : '0.3000000', receiver: `G${'C'.repeat(55)}`, status: 'completed', evidence: HASH,
    approvalsTarget: high ? 2 : 1, approvedBy: [], disputed: false, resolved: false, released: false, ...change,
  };
}

export function witnessBody(): Record<string, unknown> {
  return {
    escrow: { contractId: ESCROW, roles: { approvers: [AGENT, TREASURY], admin: AGENT }, balance: '1.0000000', milestones: [milestone(0), milestone(1), milestone(2)] },
    skill: { highValueThreshold: '0.4000000', matchesPolicy: true },
    policy: { id: 1, skill_id: 'codewitness-escrow-rehearsal-v1', skill_policy_hash: HASH, treasury_account: TREASURY, control_pubkey: TREASURY, issued_at: '2026-12-03T10:00:00.000Z' },
    memories: [{ id: 4, stream_id: `${ESCROW}:m1`, seq: 1, global_seq: 7, milestone_index: 1, kind: 'evidence', payload: { source: 'invoice', invoiceRaw: '{}' }, signer_pubkey: AGENT, batch_id: 2, leaf_index: 0, created_at: '2026-12-03T10:01:00.000Z' }],
    receipts: [{ id: 3, global_seq: 8, kind: 'antifraud', milestone_index: 1, result: 'rejected', issuer_pubkey: AGENT, issued_at: '2026-12-03T10:01:00.000Z', expires_at: '2026-12-03T10:31:00.000Z', reserved_at: null, consumed_at: null, batch_id: null }],
    audits: [{ id: 9, at: '2026-12-03T10:02:00.000Z', action: 'release', result: 'blocked', failures: [{ rule: 'MISSING_RECEIPT', detail: 'x' }], milestone_index: 1, merkle_root: ROOT }],
    anchors: [{ id: 2, merkle_root: ROOT, tree_size: 2, status: 'confirmed', tx_hash: TX, ledger: 10, created_at: '2026-12-03T10:02:00.000Z' }],
  };
}

const IDS = ['G0', 'G1', 'G2', 'G3', 'G4', 'G5'] as const;

export const paidGate = (): RunGate => ({ ok: true, failures: [], auditLogId: 1, releaseTxHash: TX, merkleRootHex: ROOT, anchorTxHash: TX, checks: IDS.map((id) => ({ id, status: 'ok' })) });

export const blockedGate = (): RunGate => ({
  ok: false, auditLogId: 2, failures: [{ rule: 'MISSING_RECEIPT', detail: 'sin recibo' }],
  checks: IDS.map((id) => (id === 'G1' ? { id, status: 'fail', codes: ['MISSING_RECEIPT'] } : { id, status: id === 'G5' ? 'skipped' : 'ok' })),
});

export const runBody = (gate: RunGate | null = blockedGate()): Record<string, unknown> => ({
  events: [{ at: '2026-12-03T10:00:00.000Z', type: 'run_started', text: 'corrida' }], gate,
  anchor: { status: 'confirmed', merkleRoot: ROOT, txHash: TX },
});
