// Flujo del proveedor (CLAUDE.md §5 y §9): sube newEvidence=SHA256(factura) on-chain y luego registra el nonce en apps/api.
import { createHash } from 'node:crypto';
import type { Keypair } from '@stellar/stellar-sdk';

export type SupplierErrorCode = 'INVALID_INPUT' | 'TW_STATUS_NOT_CONFIRMED' | 'NONCE_REGISTER_FAILED' | 'HASH_MISMATCH';

export class SupplierError extends Error {
  constructor(readonly code: SupplierErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = 'SupplierError';
  }
}

export interface SupplierInput { escrowId: string; milestoneIndex: number; invoiceRaw: string }

export interface SupplierDeps {
  supplierKey: Keypair;
  buildAndSignChangeStatus: (escrowId: string, milestoneIndex: number, evidence: string) => Promise<{ hash: string; status: 'SUCCESS' | 'FAILED' | 'UNKNOWN' }>;
  registerNonce: (escrowId: string, milestoneIndex: number) => Promise<{ nonce: string; invoiceHash: string }>;
}

export interface SupplierResult { txHash: string; nonce: string; invoiceHash: string }

export const sha256Hex = (content: string): string => createHash('sha256').update(content, 'utf8').digest('hex');

export async function submitSupplierInvoice(input: SupplierInput, deps: SupplierDeps): Promise<SupplierResult> {
  if (!input.invoiceRaw) throw new SupplierError('INVALID_INPUT', 'la factura no puede estar vacía');
  const invoiceHash = sha256Hex(input.invoiceRaw);
  const status = await deps.buildAndSignChangeStatus(input.escrowId, input.milestoneIndex, invoiceHash);
  if (status.status !== 'SUCCESS') {
    throw new SupplierError('TW_STATUS_NOT_CONFIRMED', `change-milestone-status devolvió ${status.status} (${status.hash})`);
  }
  const registered = await deps.registerNonce(input.escrowId, input.milestoneIndex);
  if (registered.invoiceHash !== invoiceHash) {
    throw new SupplierError('HASH_MISMATCH', 'el hash leído por apps/api no coincide con el enviado');
  }
  return { txHash: status.hash, nonce: registered.nonce, invoiceHash };
}
