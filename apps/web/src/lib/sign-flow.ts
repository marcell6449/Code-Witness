// Firma de fund y approve en el navegador (CLAUDE.md §8). REVISIÓN HUMANA: firmas y pagos.
// prepare: build en apps/api → xdr-guard V1-V8 con valores propios → datos V9 para mostrar.
// send: solo tras la confirmación de la persona → signXdr (Cavos) → V10 (revalida V1-V8 y compara) →
// sponsor-and-submit inmediato (la firma caduca en ~180 s). Cualquier rechazo detiene el flujo sin firmar ni enviar.
import type { XdrCheck, XdrExpected, XdrGuard, XdrLayer } from '@code-witness/core/xdr-types';
import type { ApiClient, Submitted } from './api-client.ts';

export class FlowError extends Error {
  constructor(readonly layer: XdrLayer | 'V9', detail: string) {
    super(`${layer}: ${detail}`);
    this.name = 'FlowError';
  }
}

/** Lo que la persona ve antes de firmar (V9). Los valores salen de lo validado en V1-V8, no de apps/api. */
export interface Review { expected: XdrExpected; unsignedXdr: string; shown: Record<string, string> }

export interface FlowDeps { api: Pick<ApiClient, 'buildFund' | 'buildApprove' | 'sponsor'>; guard: XdrGuard }

function unsignedFor(expected: XdrExpected, api: FlowDeps['api']): Promise<string> {
  return expected.action === 'fund'
    ? api.buildFund(expected.contractId, expected.treasury, expected.amount)
    : api.buildApprove(expected.contractId, expected.milestoneIndex, expected.treasury);
}

function passed(check: XdrCheck): Record<string, string> {
  if (!check.ok) throw new FlowError(check.layer, check.detail);
  return check.summary;
}

export async function prepare(expected: XdrExpected, deps: FlowDeps): Promise<Review> {
  const unsignedXdr = await unsignedFor(expected, deps.api);
  const summary = passed(await deps.guard.validateXdr(unsignedXdr, expected));
  const shown = { ...summary, función: expected.action === 'fund' ? 'fund_escrow' : 'approve_milestones' };
  return { expected, unsignedXdr, shown };
}

export async function send(review: Review, confirmed: boolean, signXdr: (xdr: string) => Promise<string>, deps: FlowDeps): Promise<Submitted> {
  if (!confirmed) throw new FlowError('V9', 'la persona no confirmó la acción decodificada');
  const signedXdr = await signXdr(review.unsignedXdr);
  passed(await deps.guard.validateSigned(review.unsignedXdr, signedXdr, review.expected));
  const { expected } = review;
  return deps.api.sponsor(expected.action === 'fund'
    ? { action: 'fund', escrowId: expected.contractId, signedXdr }
    : { action: 'approve', escrowId: expected.contractId, milestoneIndex: expected.milestoneIndex, signedXdr });
}
