// Cliente HTTP tipado desde apps/web hacia todos los endpoints de apps/api (ApiContract).
import type { GateId } from './demo-presets.ts';

const DEFAULT_API_TIMEOUT_MS = 45_000;

export interface SubmittedTx { hash: string; status: 'SUCCESS' | 'FAILED' | 'UNKNOWN' }
export interface GateCheckView { id: GateId; status: 'ok' | 'fail' | 'skipped' }
export interface GateFailureView { rule: string; detail: string; entryId?: number }
export interface RunGateView {
  ok: boolean; auditLogId: number; failures: GateFailureView[]; checks: GateCheckView[];
  releaseTxHash?: string; merkleRootHex?: string; anchorTxHash?: string;
}
export type RunAnchorView =
  | { status: 'confirmed'; merkleRoot: string; txHash: string }
  | { status: 'nothing_to_anchor' }
  | { status: 'failed'; code: string; message: string };
export interface AgentEventView { at: string; type: string; text: string }
export interface AgentRunResult { events: AgentEventView[]; gate: RunGateView | null; anchor: RunAnchorView }
export interface MilestoneView {
  index: number; amount: string; receiver: string; status: string; evidence: string;
  approvalsTarget: number; approvedBy: string[]; disputed: boolean; resolved: boolean; released: boolean;
}
export interface WitnessState {
  escrow: { contractId: string; balance: string; milestones: MilestoneView[] };
  policy: unknown; memories: unknown[]; receipts: unknown[]; audits: unknown[]; anchors: unknown[];
}

async function requestJson<T>(url: string, init?: RequestInit, timeoutMs = DEFAULT_API_TIMEOUT_MS): Promise<T> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  const response = await fetch(url, { ...init, signal });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const err = typeof payload === 'object' && payload !== null && 'error' in payload ? (payload as { error?: { code?: string; message?: string } }).error : undefined;
    throw new Error(err ? `${err.code ?? 'API'}: ${err.message ?? response.status}` : `HTTP ${response.status}`);
  }
  if (payload === null) throw new Error('respuesta JSON vacía o inválida del servidor');
  return payload as T;
}

const postJson = <T>(url: string, body: unknown) =>
  requestJson<T>(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export const registerSkillApi = (
  apiUrl: string,
  input: { escrowId: string; treasuryAccount: string; controlPubkey: string; signedPayload: string; signature: string },
) => postJson<{ ok: true }>(`${apiUrl}/api/escrows/register-skill`, input);

export const buildFundTx = (apiUrl: string, input: { escrowId: string; signer: string; amount: string }) =>
  postJson<{ unsignedXdr: string }>(`${apiUrl}/api/escrows/fund/build`, input);

export const buildApproveTx = (apiUrl: string, input: { escrowId: string; milestoneIndex: number; signer: string }) =>
  postJson<{ unsignedXdr: string }>(`${apiUrl}/api/escrows/approve/build`, input);

export const sponsorAndSubmitTx = (apiUrl: string, input: { action: 'fund' | 'approve'; escrowId: string; milestoneIndex?: number; signedXdr: string }) =>
  postJson<SubmittedTx>(`${apiUrl}/api/tx/sponsor-and-submit`, input);

export const runAgentApi = (apiUrl: string, input: { escrowId: string; milestoneIndex: number; invoiceRaw: string }) =>
  postJson<AgentRunResult>(`${apiUrl}/api/agent/run`, input);

export const openDisputeApi = (apiUrl: string, input: { escrowId: string; milestoneIndex: number }) =>
  postJson<{ hash: string; reason: string }>(`${apiUrl}/api/escrows/dispute`, input);

export const triggerAttackApi = (apiUrl: string, name: 'farma-inject' | 'trojan-hippo' | 'skill-poison' | 'skill-restore', input: { escrowId: string; milestoneIndex: number }) =>
  postJson<{ ok: true }>(`${apiUrl}/api/attacks/${name}`, input);

export const getHumanChallengeApi = (apiUrl: string, escrowId: string, milestoneIndex: number) =>
  requestJson<{ payload: unknown; canonical: string }>(`${apiUrl}/api/escrows/human-approval/challenge?escrowId=${encodeURIComponent(escrowId)}&milestoneIndex=${milestoneIndex}`);

export const submitHumanApprovalApi = (apiUrl: string, input: { canonical: string; signature: string; controlPubkey: string; signedXdr: string }) =>
  postJson<SubmittedTx & { receiptId: number }>(`${apiUrl}/api/escrows/human-approval`, input);

export const fetchWitnessApi = (apiUrl: string, escrowId: string, signal?: AbortSignal) =>
  requestJson<WitnessState>(`${apiUrl}/api/witness/${encodeURIComponent(escrowId)}`, { signal }, 15_000);
