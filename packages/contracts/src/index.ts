// Contratos A <-> B. No se cambian sin avisar a la otra persona.
// Formatos: JSON; montos string con 7 decimales; hashes y nonces hex de 64;
// XDR y firmas base64; fechas ISO 8601 UTC; CORS solo http://localhost:3000.
import type { Distribution, GateFailure, GateResult,MemoryKind, MemorySource, MilestoneRef, ReceiptPayload, ReceiptResult } from '@code-witness/core';

export type { AgentReleaseIntent, GateFailure, GateResult, MemoryKind, MemorySource, MilestoneRef, ReceiptPayload, ReceiptResult } from '@code-witness/core';
export type {
  ApproveExpected, Distribution, EscrowMilestoneTerms, EscrowRoles, EscrowTerms, FundExpected, ResolveExpected,
  XdrCheck, XdrContext, XdrExpected, XdrGuard, XdrLayer,
} from '@code-witness/core';

export interface ApiError { error: { code: string; message: string } }

export interface MilestoneView {
  index: number; amount: string; receiver: string; status: string; evidence: string;
  approvalsTarget: number; approvedBy: string[]; disputed: boolean; resolved: boolean; released: boolean;
}
export interface EscrowView { contractId: string; roles: Record<string, string | string[]>; balance: string; milestones: MilestoneView[] }

/** SKILL.md que hay ahora en el disco del servidor: su umbral y si es el que firmó la tesorería. */
export interface SkillView { highValueThreshold: string; matchesPolicy: boolean }

/** B implementa, A consume. */
export interface Tw {
  getEscrow(id: string): Promise<EscrowView>;
  buildApproveAndRelease(id: string, i: number, signer: string): Promise<{ unsignedXdr: string }>;
  buildDispute(id: string, i: number, signer: string, reason: string): Promise<{ unsignedXdr: string }>;
  buildResolveDispute(id: string, i: number, signer: string, distributions: Distribution[]): Promise<{ unsignedXdr: string }>;
  submit(signedXdr: string): Promise<{ hash: string; status: 'SUCCESS' | 'FAILED' | 'UNKNOWN' }>;
}

/** `codes`: fallos levantados en esa regla (solo con status 'fail'). */
export type GateCheck = { id: 'G0' | 'G1' | 'G2' | 'G3' | 'G4' | 'G5'; status: 'ok' | 'fail' | 'skipped'; codes?: GateFailure['rule'][] };
export type RunGate = GateResult & { checks: GateCheck[]; releaseTxHash?: string };

/**
 * A implementa, B consume. Se crea una por corrida con el hito que pidió el operador.
 * - remember: `source` lo fija el código del agente según de dónde salió el dato (factura, herramienta,
 *   modelo o persona), nunca el modelo; se guarda dentro del payload, que no puede traer su propio `source`.
 * - requestRelease: recibe la salida cruda del modelo. Esquema estricto (INVALID_INTENT) y mismo escrow e
 *   hito que `run` (INTENT_MISMATCH); el rechazo queda en audit_logs como cualquier bloqueo.
 *   `veto` (opcional) solo puede endurecer: se acumula como un fallo más, G0-G4 se evalúan y G5 no corre.
 */
export interface AgentDeps {
  remember(kind: MemoryKind, source: MemorySource, payload: Record<string, unknown>): Promise<{ entryId: number }>;
  verifyInvoice(invoiceRaw: string): Promise<{ receiptId: number; result: ReceiptResult; reasons: string[] }>;
  requestRelease(rawIntent: unknown, veto?: GateFailure): Promise<RunGate>;
}
export type CreateAgentDeps = (run: MilestoneRef) => AgentDeps;

/** Anclaje al terminar cada corrida del agente (con el mutex de anchorNow). Un fallo no cambia el resultado de la compuerta. */
export type RunAnchor =
  | { status: 'confirmed'; merkleRoot: string; txHash: string }
  | { status: 'nothing_to_anchor' }
  | { status: 'failed'; code: string; message: string };
/** Línea del log del agente que muestra la UI. */
export interface RunEvent { at: string; type: string; text: string }
/** Parada de la corrida por una regla del agente (no de la compuerta). `code` es estable. */
export interface RunStop { code: string; message: string }
type Submitted = { hash: string; status: 'SUCCESS' | 'FAILED' | 'UNKNOWN' };

/** apps/api (:4001). owner indica quien lo implementa. */
export interface ApiContract {
  'POST /api/escrows/register-skill': { owner: 'A'; in: { escrowId: string; treasuryAccount: string; controlPubkey: string; signedPayload: string; signature: string }; out: { ok: true } };
  'POST /api/escrows/fund/build': { owner: 'B'; in: { escrowId: string; signer: string; amount: string }; out: { unsignedXdr: string } };
  'POST /api/escrows/approve/build': { owner: 'B'; in: MilestoneRef & { signer: string }; out: { unsignedXdr: string } };
  'POST /api/tx/sponsor-and-submit': { owner: 'B'; in: { action: 'fund' | 'approve'; escrowId: string; milestoneIndex?: number; signedXdr: string }; out: Submitted };
  'POST /api/milestones/register-nonce': { owner: 'A'; in: MilestoneRef; out: { nonce: string; invoiceHash: string } };
  'GET /api/escrows/human-approval/challenge': { owner: 'A'; in: MilestoneRef; out: { payload: ReceiptPayload; canonical: string } };
  'POST /api/escrows/human-approval': { owner: 'A'; in: { canonical: string; signature: string; controlPubkey: string; signedXdr: string }; out: Submitted & { receiptId: number } };
  'POST /api/agent/run': { owner: 'B'; in: MilestoneRef & { invoiceRaw: string }; out: { events: RunEvent[]; gate: RunGate | null; anchor: RunAnchor; stop?: RunStop } };
  'POST /api/escrows/dispute': { owner: 'B'; in: MilestoneRef; out: { hash: string; reason: string } };
  'GET /api/witness/:escrowId': { owner: 'A'; in: { escrowId: string }; out: { escrow: EscrowView; policy: unknown; skill: SkillView | null; memories: unknown[]; receipts: unknown[]; audits: unknown[]; anchors: unknown[] } };
  'GET /api/demo': { owner: 'A'; in: Record<string, never>; out: { demoMode: boolean } };
  'GET /api/witness/:escrowId/proof/:globalSeq': { owner: 'A'; in: { escrowId: string; globalSeq: number }; out: { leafIndex: number; treeSize: number; siblings: string[]; root: string; txHash: string } };
  'POST /api/attacks/:name': { owner: 'A'; in: MilestoneRef; out: { ok: true } };
}

/** apps/antifraud (:4002). Responde 400 si el hash de la factura no coincide. */
export interface AntifraudContract {
  'POST /verify-invoice': { owner: 'A'; in: MilestoneRef & { skillPolicyHash: string; invoiceRaw: string }; out: { receiptId: number; result: ReceiptResult; reasons: string[] } };
}
