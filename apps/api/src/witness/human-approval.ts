// Aprobación humana (CLAUDE.md §9): el backend entrega el payload; la tesorería lo firma con signMessage y
// firma approve-milestones. Al recibirlo se revisa cada campo contra on-chain, nonce y política activa,
// se verifica la firma Cavos, se guarda el recibo y se envía la aprobación (patrocinada por B).
import type { ApiContract } from '@code-witness/contracts';
import {
  RECEIPT_TTL_MS, SIGN_DOMAINS, canonicalJson, checkSignedApprove, formatUsdc, receiptHashOf, receiptPayload, verifyCavosSignature,
  type ActivePolicy, type MilestoneRef, type OnchainMilestone, type ReceiptPayload, type SignedReceipt,
} from '@code-witness/core';
import type { StoredNonce } from '@code-witness/db';
import { ApiError } from '../errors.ts';

type Challenge = ApiContract['GET /api/escrows/human-approval/challenge'];
type Submit = ApiContract['POST /api/escrows/human-approval'];
type Submitted = { hash: string; status: 'SUCCESS' | 'FAILED' | 'UNKNOWN' };

export interface HumanApprovalDeps {
  activePolicy(escrowId: string): Promise<ActivePolicy | null>;
  milestone(ref: MilestoneRef): Promise<OnchainMilestone | null>;
  findNonce(ref: MilestoneRef): Promise<StoredNonce | null>;
  insertReceipt(receipt: SignedReceipt): Promise<{ id: number }>;
  /** Envía approve-milestones firmado por la tesorería (fee-bump de B, nunca /stellar/send-transaction) para el hito revisado. */
  submitApproval(signedXdr: string, ref: MilestoneRef): Promise<Submitted>;
  now(): Date; randomBytes(size: number): Uint8Array;
}

const PAYLOAD_KEYS = ['amount', 'domain', 'escrowId', 'expiresAt', 'invoiceHash', 'issuedAt', 'milestoneIndex', 'milestoneNonce', 'receiver', 'result', 'skillPolicyHash', 'type'];
const MAX_CLOCK_SKEW_MS = 5 * 60_000;
const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

interface Context { policy: ActivePolicy; milestone: OnchainMilestone; nonce: StoredNonce }

async function context(ref: MilestoneRef, deps: HumanApprovalDeps): Promise<Context> {
  const [policy, milestone, nonce] = await Promise.all([deps.activePolicy(ref.escrowId), deps.milestone(ref), deps.findNonce(ref)]);
  if (policy === null) throw new ApiError('STALE_POLICY', 'el escrow no tiene política activa');
  if (milestone === null) throw new ApiError('NOT_FOUND', 'el hito no existe en el escrow');
  if (nonce === null || nonce.consumedAt !== null) throw new ApiError('NONCE_EXISTS', 'el hito no tiene factura vigente registrada');
  return { policy, milestone, nonce };
}

function expectedFields(ref: MilestoneRef, c: Context): Omit<ReceiptPayload, 'issuedAt' | 'expiresAt'> {
  return {
    domain: SIGN_DOMAINS.RECEIPT, type: 'human_approval', escrowId: ref.escrowId, milestoneIndex: ref.milestoneIndex,
    receiver: c.milestone.receiver, amount: formatUsdc(c.milestone.amount), invoiceHash: hex(c.nonce.invoiceHash),
    milestoneNonce: hex(c.nonce.nonce), skillPolicyHash: hex(c.policy.skillPolicyHash), result: 'approved',
  };
}

export async function humanChallenge(ref: MilestoneRef, deps: HumanApprovalDeps): Promise<Challenge['out']> {
  const c = await context(ref, deps);
  const fields = expectedFields(ref, c);
  const payload = receiptPayload(fields, deps.now());
  return { payload, canonical: canonicalJson(payload) };
}

function parsePayload(canonical: string): ReceiptPayload {
  let value: unknown;
  try {
    value = JSON.parse(canonical);
  } catch {
    throw new ApiError('INVALID_MESSAGE', 'canonical no es JSON');
  }
  if (typeof value !== 'object' || value === null || canonicalJson(value) !== canonical) throw new ApiError('INVALID_MESSAGE', 'canonical no está en forma RFC 8785');
  if (Object.keys(value).sort().join() !== PAYLOAD_KEYS.join()) throw new ApiError('INVALID_MESSAGE', 'claves distintas de ReceiptPayload');
  return value as ReceiptPayload;
}

function checkFields(payload: ReceiptPayload, ref: MilestoneRef, c: Context, now: Date): void {
  const wanted: Record<string, unknown> = expectedFields(ref, c);
  const wrong = Object.keys(wanted).filter((key) => (payload as unknown as Record<string, unknown>)[key] !== wanted[key]);
  if (wrong.length > 0) throw new ApiError('ESCROW_MISMATCH', `campos distintos de on-chain, nonce o política: ${wrong.join(',')}`);
  const issuedAt = Date.parse(payload.issuedAt);
  const expiresAt = Date.parse(payload.expiresAt);
  if (!(issuedAt <= now.getTime() + MAX_CLOCK_SKEW_MS)) throw new ApiError('ISSUED_IN_FUTURE', 'issuedAt en el futuro');
  if (expiresAt - issuedAt !== RECEIPT_TTL_MS || !(expiresAt > now.getTime())) throw new ApiError('ESCROW_MISMATCH', 'vigencia distinta de 30 min o vencida');
}

function checkSignatures(request: Submit['in'], ref: MilestoneRef, c: Context): Uint8Array {
  if (request.controlPubkey !== c.policy.controlPubkey) throw new ApiError('UNKNOWN_ISSUER', 'la clave no es la de control de la política activa');
  const signature = Buffer.from(request.signature, 'base64');
  if (!verifyCavosSignature({ controlPubkey: c.policy.controlPubkey, message: new TextEncoder().encode(request.canonical), signature })) {
    throw new ApiError('INVALID_SIG', 'firma Cavos del payload inválida');
  }
  const xdr = checkSignedApprove(request.signedXdr, { contractId: ref.escrowId, treasury: c.policy.treasuryAccount, controlPubkey: c.policy.controlPubkey, milestoneIndex: ref.milestoneIndex });
  if (!xdr.ok) throw new ApiError('INVALID_SIG', `approve-milestones rechazado (${xdr.layer}): ${xdr.detail}`);
  return new Uint8Array(signature);
}

export async function submitHumanApproval(request: Submit['in'], deps: HumanApprovalDeps): Promise<Submit['out']> {
  const payload = parsePayload(request.canonical);
  const ref = { escrowId: payload.escrowId, milestoneIndex: payload.milestoneIndex };
  const c = await context(ref, deps);
  checkFields(payload, ref, c, deps.now());
  const signature = checkSignatures(request, ref, c);
  const canonicalPayload = new TextEncoder().encode(request.canonical);
  const salt = deps.randomBytes(32);
  const receipt: SignedReceipt = { payload, canonicalPayload, signature, salt, receiptHash: receiptHashOf(salt, canonicalPayload, signature), issuerPubkey: c.policy.controlPubkey };
  const { id } = await deps.insertReceipt(receipt);
  return { ...(await deps.submitApproval(request.signedXdr, ref)), receiptId: id };
}
