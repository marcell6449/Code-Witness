// Valores esperados de los XDR reales capturados en testnet el 2 dic (packages/core/test/fixtures).
import { readFileSync } from 'node:fs';
import type { ApproveExpected, EscrowTerms, FundExpected, ResolveExpected } from '../src/index.ts';

interface Recorded {
  contractId: string; treasury: string; agent: string; auditor: string; supplier: string;
  usdcSac: string; amount: string; escrow: EscrowTerms;
}

export const TW_FEE_ACCOUNT = 'GDDL743M3SOW6GN4HOAKU5ACA7QN36ERFBXNHY5BS7HOR2DPOSGMRCYF';

export const readFixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8').trim();

export const recorded = (): Recorded => JSON.parse(readFixture('expected.json')) as Recorded;

function context() {
  const data = recorded();
  return {
    contractId: data.contractId, treasury: data.treasury, controlPubkey: data.treasury, usdcSac: data.usdcSac,
    escrow: data.escrow, rpcUrl: 'https://soroban-testnet.stellar.org', horizonUrl: 'https://horizon-testnet.stellar.org',
    maxAuthExpirationLedger: 1000,
  };
}

export const fundExpected = (): FundExpected => ({ ...context(), action: 'fund', amount: recorded().amount });

export const approveExpected = (): ApproveExpected => ({ ...context(), action: 'approve', milestoneIndex: 2 });

export function resolveExpected(): ResolveExpected {
  const data = recorded();
  return {
    contractId: data.contractId, resolver: data.auditor, feeAccount: TW_FEE_ACCOUNT, milestoneIndex: 1,
    distributions: [{ address: data.treasury, amount: '0.1000000' }, { address: data.supplier, amount: '0.2000000' }],
    maxFeeStroops: 10_000_000,
  };
}

/** Un instante dentro de la vigencia del XDR grabado. */
export const WITHIN_LIFETIME_SECONDS = 1_796_243_600;
