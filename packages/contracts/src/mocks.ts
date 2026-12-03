// Dobles para trabajar en paralelo. Solo para desarrollo.
import { checkReleaseIntent, withSource } from '@code-witness/core';
import type { AgentDeps, EscrowTerms, EscrowView, FundExpected, GateFailure, MilestoneRef, RunGate, Tw } from './index.ts';

const G = 'G'.padEnd(56, 'A');
const C = 'C'.padEnd(56, 'A');
const AMOUNTS = ['0.3000000', '0.3000000', '0.4000000'];
const HIGH_VALUE_INDEX = 2;

export const mockEscrow: EscrowView = {
  contractId: C, roles: {}, balance: '1.0000000',
  milestones: AMOUNTS.map((amount, index) => ({
    index, amount, receiver: G, status: 'completed', evidence: 'ab'.repeat(32),
    approvalsTarget: index === HIGH_VALUE_INDEX ? 2 : 1, approvedBy: [], disputed: false, resolved: false, released: false,
  })),
};

const mockTerms: EscrowTerms = {
  engagementId: 'mock', title: 'Mock', description: 'Mock', platformFee: 0, receiverMemo: 0, trustlineContract: C,
  roles: { admin: G, platform: G, approvers: [G], serviceProviders: [G], releaseSigners: [G], disputeResolvers: [G], observers: [] },
  milestones: AMOUNTS.map((amount, index) => ({
    amount, receiver: G, description: `h${index + 1}`, status: 'pending', evidence: '',
    approvals: { target: index === HIGH_VALUE_INDEX ? 2 : 1, approvalCount: 0, approvedBy: [] },
    dispute: { isDisputed: false, reason: '', resolved: false }, released: false,
  })),
};

/** Forma de XdrExpected para fund. Las direcciones son de relleno: no decodifican como cuentas reales. */
export const mockFundExpected: FundExpected = {
  action: 'fund', amount: '1.0000000', contractId: C, treasury: G, controlPubkey: G, usdcSac: C, escrow: mockTerms,
  rpcUrl: 'https://soroban-testnet.stellar.org', horizonUrl: 'https://horizon-testnet.stellar.org', maxAuthExpirationLedger: 0,
};

export const mockTw = (escrow: EscrowView = mockEscrow, unsignedXdr = 'mock'): Tw => ({
  getEscrow: async () => escrow,
  buildApproveAndRelease: async () => ({ unsignedXdr }),
  buildDispute: async () => ({ unsignedXdr }),
  buildResolveDispute: async () => ({ unsignedXdr }),
  submit: async () => ({ hash: '00'.repeat(32), status: 'SUCCESS' }),
});

const gate = (ok: boolean): RunGate => ({
  ok, auditLogId: 1,
  failures: ok ? [] : [{ rule: 'MISSING_RECEIPT', detail: 'mock' }],
  checks: (['G0', 'G1', 'G2', 'G3', 'G4', 'G5'] as const).map((id) => ({ id, status: ok ? 'ok' : id === 'G1' ? 'fail' : id === 'G5' ? 'skipped' : 'ok' })),
});

const blocked = (failure: GateFailure): RunGate => ({ ok: false, auditLogId: 1, failures: [failure], checks: [] });

/** Mismas reglas de intent y de origen que la implementación real; el resto responde según `approve`. */
export const mockAgentDeps = (approve: boolean, run: MilestoneRef = { escrowId: C, milestoneIndex: 0 }): AgentDeps => ({
  remember: async (_kind, source, payload) => {
    const result = withSource(payload, source);
    if (!result.ok) throw new Error(result.code);
    return { entryId: 1 };
  },
  verifyInvoice: async () => ({ receiptId: 1, result: approve ? 'approved' : 'rejected', reasons: approve ? [] : ['mock'] }),
  requestRelease: async (rawIntent, veto) => {
    const intent = checkReleaseIntent(rawIntent, run);
    if (!intent.ok) return blocked(intent.failure);
    return veto === undefined ? gate(approve) : blocked(veto);
  },
});
