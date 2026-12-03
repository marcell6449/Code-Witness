// Valores esperados de los XDR reales capturados en testnet el 2 dic (packages/core/test/fixtures).
import { readFileSync } from 'node:fs';
import { Networks, Transaction, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import type { ApproveExpected, ChainState, EscrowTerms, FundExpected, ResolveExpected } from '../src/index.ts';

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

export function plainTransaction(envelope: string): Transaction {
  const tx = TransactionBuilder.fromXDR(envelope, Networks.TESTNET);
  if (!(tx instanceof Transaction)) throw new Error('se esperaba una transacción simple');
  return tx;
}

/** Copia del sobre con el cuerpo de la transacción alterado; las firmas quedan como estaban. */
export function rewriteTx(envelope: string, change: (tx: xdr.Transaction) => void): string {
  const parsed = xdr.TransactionEnvelope.fromXDR(envelope, 'base64');
  change(parsed.v1().tx());
  return parsed.toXDR('base64');
}

/** La única operación invokeHostFunction del cuerpo de un XDR de Trustless Work. */
export const hostOperation = (tx: xdr.Transaction): xdr.InvokeHostFunctionOp => at(tx.operations(), 0).body().invokeHostFunctionOp();

/** Un instante dentro de la vigencia del XDR grabado. */
export const WITHIN_LIFETIME_SECONDS = 1_796_243_600;

/** Estado de la cuenta que hace válido el XDR grabado: secuencia en Horizon = secuencia del XDR − 1. */
export function chainFor(fixture: string): ChainState {
  const sequence = BigInt(plainTransaction(readFixture(fixture)).sequence);
  return { accountSequence: sequence - 1n, nowSeconds: WITHIN_LIFETIME_SECONDS };
}

/** Elemento en la posición dada; falla con un mensaje claro si no existe. */
export function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`no hay elemento en la posición ${index} (hay ${items.length})`);
  return item;
}
