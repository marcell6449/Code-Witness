// Resolución de una disputa por el auditor: comprueba el escrow, valida el XDR y solo entonces firma.
import type { Distribution, EscrowView, ResolveExpected, Tw } from '@code-witness/contracts';
import { checkResolveXdr, toStroops } from '@code-witness/core';

const MAX_FEE_STROOPS = 10_000_000;

export interface ResolveRequest { escrowId: string; milestoneIndex: number; distributions: Distribution[] }
export interface Signer { publicKey: string; sign(unsignedXdr: string): string }
export interface ResolveDeps { tw: Tw; signer: Signer; feeAccount: string; nowSeconds: () => number }
export type ResolveOutcome = Awaited<ReturnType<Tw['submit']>>;

export class ResolveError extends Error {
  constructor(readonly code: 'NOT_RESOLVER' | 'NOT_DISPUTED' | 'BAD_DISTRIBUTION' | 'UNSAFE_XDR', detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'ResolveError';
  }
}

function checkState(escrow: EscrowView, request: ResolveRequest, resolver: string): string {
  const allowed = escrow.roles['disputeResolvers'];
  if (!Array.isArray(allowed) || !allowed.includes(resolver)) throw new ResolveError('NOT_RESOLVER', 'la llave no es resolutora del escrow');
  const milestone = escrow.milestones[request.milestoneIndex];
  if (!milestone?.disputed || milestone.resolved || milestone.released) {
    throw new ResolveError('NOT_DISPUTED', 'el hito no tiene una disputa abierta');
  }
  return milestone.amount;
}

function checkSplit(distributions: Distribution[], milestoneAmount: string): void {
  const recipients = new Set(distributions.map(({ address }) => address));
  const amounts = distributions.map(({ amount }) => toStroops(amount));
  if (recipients.size !== distributions.length || amounts.some((amount) => amount <= 0n)) {
    throw new ResolveError('BAD_DISTRIBUTION', 'destinatarios repetidos o montos no positivos');
  }
  const total = amounts.reduce((sum, amount) => sum + amount, 0n);
  if (total !== toStroops(milestoneAmount)) throw new ResolveError('BAD_DISTRIBUTION', `la suma debe ser exactamente ${milestoneAmount}`);
}

export async function resolveDispute(request: ResolveRequest, deps: ResolveDeps): Promise<ResolveOutcome> {
  const { tw, signer } = deps;
  const escrow = await tw.getEscrow(request.escrowId);
  checkSplit(request.distributions, checkState(escrow, request, signer.publicKey));
  const { unsignedXdr } = await tw.buildResolveDispute(request.escrowId, request.milestoneIndex, signer.publicKey, request.distributions);
  const expected: ResolveExpected = {
    contractId: request.escrowId, resolver: signer.publicKey, feeAccount: deps.feeAccount,
    milestoneIndex: request.milestoneIndex, distributions: request.distributions, maxFeeStroops: MAX_FEE_STROOPS,
  };
  const check = checkResolveXdr(unsignedXdr, expected, deps.nowSeconds());
  if (!check.ok) throw new ResolveError('UNSAFE_XDR', `${check.layer}: ${check.detail}`);
  return tw.submit(signer.sign(unsignedXdr));
}
