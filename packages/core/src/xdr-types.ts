// Contrato de xdr-guard (CLAUDE.md §8). Los valores esperados salen de la configuración del
// frontend, de la acción pulsada y de su propio RPC; nunca de apps/api.

export interface EscrowRoles {
  admin: string; platform: string; approvers: string[]; serviceProviders: string[];
  releaseSigners: string[]; disputeResolvers: string[]; observers: string[];
}

export interface EscrowMilestoneTerms {
  amount: string; receiver: string; description: string; status: string; evidence: string;
  approvals: { target: number; approvalCount: number; approvedBy: string[] };
  dispute: { isDisputed: boolean; reason: string; resolved: boolean };
  released: boolean;
}

/** Estructura completa que viaja como segundo argumento de fund_escrow. */
export interface EscrowTerms {
  engagementId: string; title: string; description: string; platformFee: number; receiverMemo: number;
  trustlineContract: string; roles: EscrowRoles; milestones: EscrowMilestoneTerms[];
}

export interface XdrContext {
  contractId: string; treasury: string; usdcSac: string; escrow: EscrowTerms;
  /** Clave de control de la tesorería: única firma de sobre admitida tras firmar (V10 y patrocinio). */
  controlPubkey: string;
  rpcUrl: string; horizonUrl: string;
  /** Último ledger aceptable para firmas con credencial de dirección (V6). */
  maxAuthExpirationLedger: number;
}

export type FundExpected = XdrContext & { action: 'fund'; amount: string };
export type ApproveExpected = XdrContext & { action: 'approve'; milestoneIndex: number };
export type XdrExpected = FundExpected | ApproveExpected;

export interface Distribution { address: string; amount: string }

/** Lo que el auditor exige antes de firmar una resolución. */
export interface ResolveExpected {
  contractId: string; resolver: string; feeAccount: string; milestoneIndex: number;
  distributions: Distribution[]; maxFeeStroops: number;
}

export type XdrLayer = 'V1' | 'V2' | 'V3' | 'V4' | 'V5' | 'V6' | 'V7' | 'V8' | 'V10';
export type XdrCheck = { ok: true; summary: Record<string, string> } | { ok: false; layer: XdrLayer; detail: string };

export interface XdrGuard {
  validateXdr(xdr: string, expected: XdrExpected): Promise<XdrCheck>;
  validateSigned(unsignedXdr: string, signedXdr: string, expected: XdrExpected): Promise<XdrCheck>;
}
