export type MemoryKind = 'intent' | 'tool_call' | 'tool_output' | 'decision' | 'evidence';
export type ReceiptKind = 'antifraud' | 'human_approval';
export type ReceiptResult = 'approved' | 'rejected';
export const SIGN_DOMAINS = { SKILL_POLICY: 'codewitness:v1:skill_policy', RECEIPT: 'codewitness:v1:receipt', MEMORY: 'codewitness:v1:memory' } as const;
export interface SkillPolicyConfig { skill_id: string; policy_version: number; required_receipts: ReceiptKind[]; high_value_threshold_usdc: string; verifier_pubkey: string; require_onchain_evidence_match: boolean; }
export interface MilestoneRef { escrowId: string; milestoneIndex: number; }
/** Única salida del modelo (CLAUDE.md §3). withGate la valida con checkReleaseIntent antes de evaluar G0–G5. */
export interface AgentReleaseIntent { escrowId: string; milestoneIndex: number; citedEntryIds: number[]; }
/** `payload.source` declara el origen de la memoria (memory-source.ts). */
export interface MemoryEnvelope { domain: typeof SIGN_DOMAINS.MEMORY; streamId: string; kind: MemoryKind; payload: Record<string, unknown>; }
export interface ReceiptPayload {
  domain: typeof SIGN_DOMAINS.RECEIPT; type: ReceiptKind; escrowId: string; milestoneIndex: number;
  receiver: string; amount: string; invoiceHash: string; milestoneNonce: string; skillPolicyHash: string; // hashes en hex
  result: ReceiptResult; issuedAt: string; expiresAt: string;
}
export interface MemoryEntry {
  id: number; streamId: string; seq: number; globalSeq: number; escrowId: string; milestoneIndex: number;
  kind: MemoryKind; payload: Record<string, unknown>; canonicalPayload: Uint8Array; salt: Uint8Array;
  prevHash: Uint8Array; entryHash: Uint8Array; signature: Uint8Array; signerPubkey: string;
  batchId: number | null; leafIndex: number | null; createdAt: Date;
}
export interface ExecutionReceipt {
  id: number; globalSeq: number; kind: ReceiptKind; escrowId: string; milestoneIndex: number; receiver: string; amount: string;
  invoiceHash: Uint8Array; milestoneNonce: Uint8Array; skillPolicyHash: Uint8Array; result: ReceiptResult;
  payload: ReceiptPayload; canonicalPayload: Uint8Array; salt: Uint8Array; receiptHash: Uint8Array;
  issuerPubkey: string; signature: Uint8Array; issuedAt: Date; expiresAt: Date;
  reservedAt: Date | null; consumedAt: Date | null; batchId: number | null; leafIndex: number | null;
}
export interface GateFailure {
  rule: 'INVALID_INTENT' | 'INTENT_MISMATCH' | 'SKILL_POISONING' | 'UNKNOWN_ISSUER' | 'MISSING_RECEIPT' | 'RECEIPT_REJECTED' | 'EXPIRED_RECEIPT' | 'REPLAYED_RECEIPT'
    | 'NONCE_MISMATCH' | 'PARAMETER_MISMATCH' | 'EVIDENCE_MISMATCH' | 'MISSING_ONCHAIN_APPROVAL' | 'MILESTONE_NOT_COMPLETED'
    | 'MILESTONE_DISPUTED' | 'PAYLOAD_MISMATCH' | 'INVALID_HASH' | 'INVALID_SIG' | 'BROKEN_CHAIN' | 'NOT_ANCHORED' | 'ANCHOR_MISMATCH'
    // Fail-closed fuera de la tabla de §7: lectura imposible, pago fallido o resultado incierto (hito bloqueado).
    | 'GATE_UNAVAILABLE' | 'PAYMENT_FAILED' | 'PAYMENT_UNCERTAIN';
  entryId?: number; detail: string;
}
export interface GateResult { ok: boolean; failures: GateFailure[]; merkleRootHex?: string; anchorTxHash?: string; auditLogId: number; }
