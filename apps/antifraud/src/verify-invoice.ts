// POST /verify-invoice (CLAUDE.md §9): receiver y amount salen del GET propio del escrow; la factura
// debe ser la registrada con el nonce del hito (si no, 400). Aprobado o rechazado, el recibo se firma y guarda.
import type { AntifraudContract } from '@code-witness/contracts';
import {
  formatUsdc, receiptPayload, sameBytes, sha256, signAntifraudReceipt,
  type MilestoneRef, type SignedReceipt,
} from '@code-witness/core';
import type { StoredNonce } from '@code-witness/db';
import type { Keypair } from '@stellar/stellar-sdk';
import { evaluate, parseInvoice } from './rules.ts';

export type VerifyInvoiceRequest = AntifraudContract['POST /verify-invoice']['in'];
export type VerifyInvoiceResponse = AntifraudContract['POST /verify-invoice']['out'];

const STATUS = { NONCE_MISSING: 400, INVOICE_HASH_MISMATCH: 400, MILESTONE_NOT_FOUND: 404, UPSTREAM_UNAVAILABLE: 502 } as const;
export type AntifraudErrorCode = keyof typeof STATUS;

export class AntifraudError extends Error {
  readonly status: number;
  constructor(readonly code: AntifraudErrorCode, detail: string) {
    super(detail);
    this.status = STATUS[code];
  }
}

export interface VerifyInvoiceDeps {
  findNonce(ref: MilestoneRef): Promise<StoredNonce | null>;
  invoiceUsedElsewhere(ref: MilestoneRef, invoiceHash: Uint8Array): Promise<boolean>;
  readMilestone(ref: MilestoneRef): Promise<{ receiver: string; amount: string } | null>;
  insertReceipt(receipt: SignedReceipt): Promise<{ id: number }>;
  signer: Keypair; riskList: ReadonlySet<string>; now: () => Date; randomBytes: (size: number) => Uint8Array;
}

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

async function registeredNonce(ref: MilestoneRef, invoiceHash: Uint8Array, deps: VerifyInvoiceDeps): Promise<StoredNonce> {
  const nonce = await deps.findNonce(ref);
  if (nonce === null) throw new AntifraudError('NONCE_MISSING', 'el hito no tiene factura registrada (register-nonce)');
  if (!sameBytes(nonce.invoiceHash, invoiceHash)) throw new AntifraudError('INVOICE_HASH_MISMATCH', 'SHA256(invoiceRaw) no es el invoice_hash del nonce');
  return nonce;
}

async function onchainMilestone(ref: MilestoneRef, deps: VerifyInvoiceDeps): Promise<{ receiver: string; amount: string }> {
  let milestone: { receiver: string; amount: string } | null;
  try {
    milestone = await deps.readMilestone(ref);
  } catch (error) {
    throw new AntifraudError('UPSTREAM_UNAVAILABLE', `no se pudo leer el escrow: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (milestone === null) throw new AntifraudError('MILESTONE_NOT_FOUND', 'el hito no existe en el escrow');
  return { receiver: milestone.receiver, amount: formatUsdc(milestone.amount) };
}

export async function verifyInvoice(request: VerifyInvoiceRequest, deps: VerifyInvoiceDeps): Promise<VerifyInvoiceResponse> {
  const ref = { escrowId: request.escrowId, milestoneIndex: request.milestoneIndex };
  const invoiceHash = sha256(new TextEncoder().encode(request.invoiceRaw));
  const nonce = await registeredNonce(ref, invoiceHash, deps);
  const milestone = await onchainMilestone(ref, deps);
  const duplicate = await deps.invoiceUsedElsewhere(ref, invoiceHash);
  const reasons = evaluate(parseInvoice(request.invoiceRaw), { ...milestone, riskList: deps.riskList, duplicate });
  const result = reasons.length === 0 ? 'approved' : 'rejected';
  const payload = receiptPayload({
    type: 'antifraud', ...ref, ...milestone, invoiceHash: hex(invoiceHash), milestoneNonce: hex(nonce.nonce),
    skillPolicyHash: request.skillPolicyHash, result,
  }, deps.now());
  const stored = await deps.insertReceipt(signAntifraudReceipt(payload, deps.signer, deps.randomBytes(32)));
  return { receiptId: stored.id, result, reasons };
}
