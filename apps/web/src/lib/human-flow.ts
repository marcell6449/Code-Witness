// Aprobación humana del hito de alto valor (CLAUDE.md §9). REVISIÓN HUMANA: firmas y pagos.
// prepareHuman: challenge de apps/api revisado campo por campo (V7 con el escrow del RPC del navegador) y
// approve_milestones validado V1-V8. sendHuman: solo tras confirmar (V9) firma el recibo (signMessage) y el
// XDR (signXdr), revalida V10 y entrega ambos a /api/escrows/human-approval, que patrocina el envío.
import type { ApproveExpected } from '@code-witness/core/xdr-types';
import { callApi, submitted, type ApiDeps, type Submitted } from './api-client.ts';
import { reviewHumanChallenge, type HumanContext } from './message-review.ts';
import { FlowError, prepare, type FlowDeps, type Review } from './sign-flow.ts';

export interface HumanReview { canonical: string; approve: Review }
export interface Signature { signature: Uint8Array; publicKey: string }
export interface HumanSigner { signMessage(message: string): Promise<Signature>; signXdr(xdr: string): Promise<string> }
export interface HumanDeps extends FlowDeps { apiDeps: ApiDeps }

export async function prepareHuman(expected: ApproveExpected, ctx: HumanContext, deps: HumanDeps): Promise<HumanReview> {
  const query = `escrowId=${encodeURIComponent(expected.contractId)}&milestoneIndex=${expected.milestoneIndex}`;
  const challenge = await callApi(deps.apiDeps, 'GET', `/api/escrows/human-approval/challenge?${query}`);
  const canonical = challenge['canonical'];
  if (typeof canonical !== 'string') throw new FlowError('V9', 'challenge sin canonical');
  reviewHumanChallenge(canonical, ctx);
  return { canonical, approve: await prepare(expected, deps) };
}

const base64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));

export async function sendHuman(review: HumanReview, confirmed: boolean, signer: HumanSigner, deps: HumanDeps): Promise<Submitted & { receiptId: number }> {
  if (!confirmed) throw new FlowError('V9', 'la persona no confirmó la aprobación');
  const { expected, unsignedXdr } = review.approve;
  const message = await signer.signMessage(review.canonical);
  if (message.publicKey !== expected.controlPubkey) throw new FlowError('V9', 'signMessage firmó con otra clave de control');
  const signedXdr = await signer.signXdr(unsignedXdr);
  const v10 = await deps.guard.validateSigned(unsignedXdr, signedXdr, expected);
  if (!v10.ok) throw new FlowError(v10.layer, v10.detail);
  const body = { canonical: review.canonical, signature: base64(message.signature), controlPubkey: message.publicKey, signedXdr };
  const response = await callApi(deps.apiDeps, 'POST', '/api/escrows/human-approval', body);
  const receiptId = response['receiptId'];
  if (typeof receiptId !== 'number') throw new FlowError('V9', 'respuesta sin receiptId');
  return { ...submitted(response), receiptId };
}
