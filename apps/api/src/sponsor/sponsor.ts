// Patrocinio (CLAUDE.md §8). REVISIÓN HUMANA: firmas y pagos. Sobre el XDR firmado repite V1-V6 con la
// excepción de V1 (exactamente una firma de sobre, válida, de la clave de control de la política activa),
// envuelve en fee-bump firmado solo por SPONSOR, envía por Stellar RPC y confirma por innerHash.
// Los valores esperados salen de la política activa y del escrow on-chain, nunca del cuerpo de la petición.
import { checkSignedEnvelope, type XdrContext, type XdrExpected } from '@code-witness/core';
import type { Keypair, xdr } from '@stellar/stellar-sdk';
import { decodeEscrowTerms, fundAmount } from './escrow-terms.ts';
import { SponsorError } from './errors.ts';
import { wrapFeeBump } from './fee-bump.ts';

export type Submitted = { hash: string; status: 'SUCCESS' | 'FAILED' | 'UNKNOWN' };

export interface SponsorChain {
  /** Estructura del escrow leída on-chain (get_escrow simulado en el RPC de apps/api). */
  readEscrow(contractId: string): Promise<xdr.ScVal>;
  accountSequence(account: string): Promise<bigint>;
  latestLedger(): Promise<number>;
  /** Envía el sobre fee-bump por RPC (nunca por /stellar/send-transaction) y confirma la tx interna. */
  submit(envelope: string, innerHash: string): Promise<Submitted>;
}

export interface SponsorDeps {
  activePolicy(escrowId: string): Promise<{ treasuryAccount: string; controlPubkey: string } | null>;
  chain: SponsorChain;
  sponsor: Keypair; usdcSac: string; rpcUrl: string; horizonUrl: string;
  nowSeconds(): number;
}

export type SponsorRequest =
  | { action: 'fund'; escrowId: string; signedXdr: string }
  | { action: 'approve'; escrowId: string; milestoneIndex: number; signedXdr: string };

/** Ventana de expiración de autorizaciones con credencial de dirección (~10 min a 5 s por ledger). */
export const MAX_AUTH_LEDGERS = 120;

async function context(request: SponsorRequest, deps: SponsorDeps): Promise<XdrContext> {
  const policy = await deps.activePolicy(request.escrowId);
  if (policy === null) throw new SponsorError('NO_ACTIVE_POLICY', 'el escrow no tiene política activa');
  const [escrowValue, latest] = await Promise.all([deps.chain.readEscrow(request.escrowId), deps.chain.latestLedger()]);
  return {
    contractId: request.escrowId, treasury: policy.treasuryAccount, controlPubkey: policy.controlPubkey,
    usdcSac: deps.usdcSac, escrow: decodeEscrowTerms(escrowValue), rpcUrl: deps.rpcUrl, horizonUrl: deps.horizonUrl,
    maxAuthExpirationLedger: latest + MAX_AUTH_LEDGERS,
  };
}

function expectedFor(request: SponsorRequest, base: XdrContext): XdrExpected {
  return request.action === 'fund'
    ? { ...base, action: 'fund', amount: fundAmount(base.escrow) }
    : { ...base, action: 'approve', milestoneIndex: request.milestoneIndex };
}

/** Valida, patrocina y envía. Un resultado incierto vuelve como UNKNOWN y nunca se reintenta aquí. */
export async function sponsorAndSubmit(request: SponsorRequest, deps: SponsorDeps): Promise<Submitted> {
  const expected = expectedFor(request, await context(request, deps));
  const accountSequence = await deps.chain.accountSequence(expected.treasury);
  const check = checkSignedEnvelope(request.signedXdr, expected, { accountSequence, nowSeconds: deps.nowSeconds() });
  if (!check.ok) throw new SponsorError('XDR_REJECTED', `${check.layer}: ${check.detail}`);
  const { feeBump, innerHash } = wrapFeeBump(request.signedXdr, deps.sponsor);
  return deps.chain.submit(feeBump.toXDR(), innerHash);
}
