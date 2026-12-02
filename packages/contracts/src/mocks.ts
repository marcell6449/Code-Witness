// Dobles para trabajar en paralelo. Solo para desarrollo.
import type { AgentDeps, EscrowView, RunGate } from './index.ts';

const G = 'G'.padEnd(56, 'A');

export const mockEscrow: EscrowView = {
  contractId: 'C'.padEnd(56, 'A'), roles: {}, balance: '1.0000000',
  milestones: ['0.3000000', '0.3000000', '0.4000000'].map((amount, index) => ({
    index, amount, receiver: G, status: 'completed', evidence: 'ab'.repeat(32),
    approvalsTarget: index === 2 ? 2 : 1, approvedBy: [], disputed: false, resolved: false, released: false,
  })),
};

const gate = (ok: boolean): RunGate => ({
  ok, auditLogId: 1,
  failures: ok ? [] : [{ rule: 'MISSING_RECEIPT', detail: 'mock' }],
  checks: (['G0', 'G1', 'G2', 'G3', 'G4', 'G5'] as const).map((id) => ({ id, status: ok ? 'ok' : id === 'G1' ? 'fail' : id === 'G5' ? 'skipped' : 'ok' })),
});

export const mockAgentDeps = (approve: boolean): AgentDeps => ({
  remember: async () => ({ entryId: 1 }),
  verifyInvoice: async () => ({ receiptId: 1, result: approve ? 'approved' : 'rejected', reasons: approve ? [] : ['mock'] }),
  requestRelease: async () => gate(approve),
});
