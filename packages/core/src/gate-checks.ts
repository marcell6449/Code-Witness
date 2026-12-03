// G0-G3 de la compuerta (CLAUDE.md §7), puras sobre una foto tomada por la compuerta. Acumulan fallos.
// El umbral y los recibos exigidos salen del SKILL.md del disco; si G0 falla, lo que depende del YAML no se evalúa.
import { canonicalBytes, toStroops } from './canonical.ts';
import { verifyCavosSignature } from './cavos-prefix.ts';
import { receiptHashOf, sameBytes, streamIdOf, verifyStream, type StreamHead } from './chain.ts';
import { antifraudSignatureValid } from './receipt.ts';
import { parseSkillPolicy, parseSkillPolicyMessage, skillPolicyHash } from './skill.ts';
import { SIGN_DOMAINS, type ExecutionReceipt, type GateFailure, type MemoryEntry, type MilestoneRef, type ReceiptKind, type SkillPolicyConfig } from './types.ts';

export interface ActivePolicy {
  escrowId: string; skillPolicyHash: Uint8Array; signedPayload: Uint8Array; treasuryAccount: string;
  controlPubkey: string; signature: Uint8Array; issuedAt: Date;
}

/** Hito leído con el GET on-chain (nunca de la BD ni del modelo). */
export interface OnchainMilestone {
  amount: string; receiver: string; status: string; evidence: string;
  approvedBy: string[]; disputed: boolean; released: boolean;
}

export interface GateNonce { nonce: Uint8Array; invoiceHash: Uint8Array; reservedAt: Date | null; consumedAt: Date | null }

export interface GateSnapshot {
  ref: MilestoneRef; now: Date; antifraudPubkey: string; memoryPubkey: string;
  policy: ActivePolicy | null; diskSkill: string; signers: { key: string; weight: number }[];
  approvers: string[]; milestone: OnchainMilestone; nonce: GateNonce | null;
  /** El más reciente de cada tipo para el hito (lo elige la compuerta, no el modelo). */
  receipts: Partial<Record<ReceiptKind, ExecutionReceipt>>;
  memories: MemoryEntry[]; head: StreamHead | null; citedEntryIds: number[];
}

export type Fail = (rule: GateFailure['rule'], detail: string, entryId?: number) => void;

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');
const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

function checkSignedPolicy(s: GateSnapshot, policy: ActivePolicy, fail: Fail): void {
  if (!s.approvers.includes(policy.treasuryAccount)) fail('UNKNOWN_ISSUER', 'la tesorería de la política no es approver del escrow');
  if (!s.signers.some((signer) => signer.key === policy.controlPubkey && signer.weight > 0)) fail('UNKNOWN_ISSUER', 'la clave de control no es signer con peso en Horizon');
  if (!verifyCavosSignature({ controlPubkey: policy.controlPubkey, message: policy.signedPayload, signature: policy.signature })) {
    fail('UNKNOWN_ISSUER', 'firma Cavos de la política inválida');
  }
  try {
    const message = parseSkillPolicyMessage(text(policy.signedPayload));
    if (message.escrowId !== s.ref.escrowId || message.skillPolicyHash !== hex(policy.skillPolicyHash)) fail('SKILL_POISONING', 'el mensaje firmado no es el de esta política');
  } catch {
    fail('SKILL_POISONING', 'signed_payload no es un mensaje de política válido');
  }
}

/** G0. Devuelve el YAML del disco solo si G0 pasó por completo. */
export function checkPolicy(s: GateSnapshot, fail: Fail): SkillPolicyConfig | null {
  const before = { count: 0 };
  const counted: Fail = (...args) => { before.count += 1; fail(...args); };
  if (s.policy === null || s.policy.escrowId !== s.ref.escrowId) {
    fail('SKILL_POISONING', 'no hay política activa firmada para el escrow');
    return null;
  }
  checkSignedPolicy(s, s.policy, counted);
  if (skillPolicyHash(s.diskSkill) !== hex(s.policy.skillPolicyHash)) counted('SKILL_POISONING', 'SKILL.md del disco distinto del firmado');
  let config: SkillPolicyConfig | null = null;
  try {
    config = parseSkillPolicy(s.diskSkill);
  } catch {
    counted('SKILL_POISONING', 'el front matter de SKILL.md no es válido');
  }
  if (config !== null && config.verifier_pubkey !== s.antifraudPubkey) counted('UNKNOWN_ISSUER', 'verifier_pubkey del YAML no es ANTIFRAUD_PUBKEY');
  return before.count === 0 ? config : null;
}

export function isHighValue(milestone: OnchainMilestone, config: SkillPolicyConfig): boolean {
  return toStroops(milestone.amount) >= toStroops(config.high_value_threshold_usdc);
}

/** Recibos exigidos: antifraud siempre; human_approval si el YAML válido lo pide por monto. */
export function requiredKinds(milestone: OnchainMilestone, config: SkillPolicyConfig | null): ReceiptKind[] {
  return config !== null && isHighValue(milestone, config) ? ['antifraud', 'human_approval'] : ['antifraud'];
}

function payloadOf(receipt: ExecutionReceipt): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text(receipt.canonicalPayload));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    return sameBytes(canonicalBytes(receipt.payload), receipt.canonicalPayload) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function checkIssuer(s: GateSnapshot, kind: ReceiptKind, receipt: ExecutionReceipt, fail: Fail): void {
  const issuer = kind === 'antifraud' ? s.antifraudPubkey : s.policy?.controlPubkey;
  if (issuer === undefined || receipt.issuerPubkey !== issuer) {
    fail('UNKNOWN_ISSUER', `emisor del recibo ${kind} no admitido`, receipt.id);
    return;
  }
  const valid = kind === 'antifraud'
    ? antifraudSignatureValid(issuer, receipt.canonicalPayload, receipt.signature)
    : verifyCavosSignature({ controlPubkey: issuer, message: receipt.canonicalPayload, signature: receipt.signature });
  if (!valid) fail('INVALID_SIG', `firma del recibo ${kind} inválida`, receipt.id);
}

function checkState(s: GateSnapshot, receipt: ExecutionReceipt, fields: Record<string, unknown>, fail: Fail): void {
  if (fields.result !== 'approved') fail('RECEIPT_REJECTED', `el recibo ${String(fields.type)} no está aprobado`, receipt.id);
  const expiresAt = typeof fields.expiresAt === 'string' ? Date.parse(fields.expiresAt) : Number.NaN;
  if (!(expiresAt > s.now.getTime())) fail('EXPIRED_RECEIPT', 'recibo vencido', receipt.id);
  if (receipt.consumedAt !== null || receipt.reservedAt !== null) fail('REPLAYED_RECEIPT', 'recibo ya consumido o reservado', receipt.id);
}

function checkBinding(s: GateSnapshot, receipt: ExecutionReceipt, fields: Record<string, unknown>, fail: Fail): void {
  if (s.nonce === null || fields.milestoneNonce !== hex(s.nonce.nonce)) fail('NONCE_MISMATCH', 'el recibo no lleva el nonce del hito', receipt.id);
  const expected: Record<string, unknown> = {
    escrowId: s.ref.escrowId, milestoneIndex: s.ref.milestoneIndex, receiver: s.milestone.receiver,
    invoiceHash: s.nonce === null ? null : hex(s.nonce.invoiceHash), skillPolicyHash: s.policy === null ? null : hex(s.policy.skillPolicyHash),
  };
  const wrong = Object.keys(expected).filter((key) => fields[key] !== expected[key]);
  const amountOk = typeof fields.amount === 'string' && toStroops(fields.amount) === toStroops(s.milestone.amount);
  if (wrong.length > 0 || !amountOk) fail('PARAMETER_MISMATCH', `campos distintos de on-chain o política: ${[...wrong, ...(amountOk ? [] : ['amount'])].join(',')}`, receipt.id);
}

function checkReceipt(s: GateSnapshot, kind: ReceiptKind, fail: Fail): void {
  const receipt = s.receipts[kind];
  if (receipt === undefined) {
    fail('MISSING_RECEIPT', `falta el recibo ${kind} del hito`);
    return;
  }
  const fields = payloadOf(receipt);
  if (fields === null || fields.domain !== SIGN_DOMAINS.RECEIPT || fields.type !== kind) {
    fail('PAYLOAD_MISMATCH', `el recibo ${kind} no coincide con su canónico, dominio o tipo`, receipt.id);
    return;
  }
  checkIssuer(s, kind, receipt, fail);
  checkState(s, receipt, fields, fail);
  checkBinding(s, receipt, fields, fail);
}

/** G1. Devuelve los recibos usados. */
export function checkReceipts(s: GateSnapshot, config: SkillPolicyConfig | null, fail: Fail): ExecutionReceipt[] {
  const kinds = requiredKinds(s.milestone, config);
  kinds.forEach((kind) => checkReceipt(s, kind, fail));
  return kinds.map((kind) => s.receipts[kind]).filter((receipt): receipt is ExecutionReceipt => receipt !== undefined);
}

/** G2. */
export function checkEscrow(s: GateSnapshot, config: SkillPolicyConfig | null, fail: Fail): void {
  const { milestone } = s;
  if (s.nonce === null || milestone.evidence !== hex(s.nonce.invoiceHash)) fail('EVIDENCE_MISMATCH', 'evidence on-chain distinta del invoiceHash del nonce');
  if (milestone.status !== 'completed' || milestone.released) fail('MILESTONE_NOT_COMPLETED', milestone.released ? 'el hito ya fue liberado' : `estado ${milestone.status}`);
  if (milestone.disputed) fail('MILESTONE_DISPUTED', 'el hito está en disputa');
  const treasury = s.policy?.treasuryAccount;
  if (config !== null && isHighValue(milestone, config) && (treasury === undefined || !milestone.approvedBy.includes(treasury))) {
    fail('MISSING_ONCHAIN_APPROVAL', 'hito de alto valor sin la aprobación on-chain de tesorería');
  }
}

/** G3: todas las memorias del stream y el receipt_hash de cada recibo usado. */
export function checkIntegrity(s: GateSnapshot, used: ExecutionReceipt[], fail: Fail): void {
  const streamId = streamIdOf(s.ref.escrowId, s.ref.milestoneIndex);
  verifyStream(s.memories, { streamId, memoryPubkey: s.memoryPubkey, head: s.head, citedEntryIds: s.citedEntryIds })
    .forEach((failure) => fail(failure.rule, failure.detail, failure.entryId));
  used.forEach((receipt) => {
    if (!sameBytes(receiptHashOf(receipt.salt, receipt.canonicalPayload, receipt.signature), receipt.receiptHash)) {
      fail('INVALID_HASH', 'receipt_hash no se recalcula', receipt.id);
    }
  });
}
