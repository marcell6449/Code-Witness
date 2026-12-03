// Recibos firmados (CLAUDE.md §9-§10): firma Ed25519 de SHA256(canonical_payload) y
// receipt_hash = SHA256(salt32 || canonical_payload || signature). TTL de 30 minutos.
import type { Keypair } from '@stellar/stellar-sdk';
import { canonicalBytes } from './canonical.ts';
import { receiptHashOf, sha256, validSignature } from './chain.ts';
import { SIGN_DOMAINS, type ReceiptKind, type ReceiptPayload, type ReceiptResult } from './types.ts';

export const RECEIPT_TTL_MS = 30 * 60_000;
export const RECEIPT_SALT_BYTES = 32;

export interface ReceiptFields {
  type: ReceiptKind; escrowId: string; milestoneIndex: number; receiver: string; amount: string;
  invoiceHash: string; milestoneNonce: string; skillPolicyHash: string; result: ReceiptResult;
}

export function receiptPayload(fields: ReceiptFields, issuedAt: Date): ReceiptPayload {
  return {
    domain: SIGN_DOMAINS.RECEIPT, type: fields.type, escrowId: fields.escrowId, milestoneIndex: fields.milestoneIndex,
    receiver: fields.receiver, amount: fields.amount, invoiceHash: fields.invoiceHash, milestoneNonce: fields.milestoneNonce,
    skillPolicyHash: fields.skillPolicyHash, result: fields.result,
    issuedAt: issuedAt.toISOString(), expiresAt: new Date(issuedAt.getTime() + RECEIPT_TTL_MS).toISOString(),
  };
}

export interface SignedReceipt {
  payload: ReceiptPayload; canonicalPayload: Uint8Array; signature: Uint8Array;
  salt: Uint8Array; receiptHash: Uint8Array; issuerPubkey: string;
}

/** Recibo de antifraude: la firma cubre SHA256 del canónico; el salt lo aporta quien llama. */
export function signAntifraudReceipt(payload: ReceiptPayload, signer: Keypair, salt: Uint8Array): SignedReceipt {
  if (salt.length !== RECEIPT_SALT_BYTES) throw new Error(`el salt del recibo debe tener ${RECEIPT_SALT_BYTES} bytes`);
  const canonicalPayload = canonicalBytes(payload);
  const signature = new Uint8Array(signer.sign(Buffer.from(sha256(canonicalPayload))));
  return {
    payload, canonicalPayload, signature, salt, issuerPubkey: signer.publicKey(),
    receiptHash: receiptHashOf(salt, canonicalPayload, signature),
  };
}

export const antifraudSignatureValid = (pubkey: string, canonicalPayload: Uint8Array, signature: Uint8Array): boolean =>
  validSignature(pubkey, sha256(canonicalPayload), signature);
