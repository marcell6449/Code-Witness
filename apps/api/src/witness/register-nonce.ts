// POST /api/milestones/register-nonce (CLAUDE.md §9): una factura por hito. Lee `evidence` on-chain
// (el invoiceHash que subió el proveedor) y genera un nonce de 32 bytes; si el hito ya tiene nonce, 409.
import type { ApiContract } from '@code-witness/contracts';
import type { MilestoneRef } from '@code-witness/core';
import { ApiError } from '../errors.ts';

export type RegisterNonce = ApiContract['POST /api/milestones/register-nonce'];
export const NONCE_BYTES = 32;
const INVOICE_HASH = /^[0-9a-f]{64}$/;

export interface RegisterNonceDeps {
  /** `evidence` del hito leída con el GET on-chain; null si el hito no existe. */
  readEvidence(ref: MilestoneRef): Promise<string | null>;
  /** false si el hito ya tenía nonce. */
  insertNonce(ref: MilestoneRef, nonce: Uint8Array, invoiceHash: Uint8Array): Promise<boolean>;
  randomBytes(size: number): Uint8Array;
}

async function evidenceOf(ref: MilestoneRef, deps: RegisterNonceDeps): Promise<string> {
  let evidence: string | null;
  try {
    evidence = await deps.readEvidence(ref);
  } catch (error) {
    throw new ApiError('UPSTREAM_UNAVAILABLE', `no se pudo leer el escrow: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (evidence === null) throw new ApiError('NOT_FOUND', 'el hito no existe en el escrow');
  if (!INVOICE_HASH.test(evidence)) throw new ApiError('EVIDENCE_INVALID', 'evidence on-chain no es un invoiceHash de 64 hex');
  return evidence;
}

export async function registerNonce(ref: MilestoneRef, deps: RegisterNonceDeps): Promise<RegisterNonce['out']> {
  const invoiceHash = await evidenceOf(ref, deps);
  const nonce = deps.randomBytes(NONCE_BYTES);
  if (nonce.length !== NONCE_BYTES) throw new ApiError('INTERNAL', 'nonce de longitud inválida');
  if (!(await deps.insertNonce(ref, nonce, Buffer.from(invoiceHash, 'hex')))) {
    throw new ApiError('NONCE_EXISTS', 'el hito ya tiene una factura registrada');
  }
  return { nonce: Buffer.from(nonce).toString('hex'), invoiceHash };
}
