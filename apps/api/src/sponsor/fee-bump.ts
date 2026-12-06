// Fee-bump CAP-15 del patrocinio (CLAUDE.md §8). SPONSOR firma solo el sobre exterior; la tx interna,
// ya firmada por la clave de control, no se toca. base = max(100, ceil((fee − resourceFee) / ops)) en stroops.
import { FeeBumpTransaction, Keypair, Networks, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import { SponsorError } from './errors.ts';

export const MIN_BASE_FEE = 100n;
export const MAX_BASE_FEE = 100_000n;

/** resourceFee de una tx Soroban; 0 si no trae datos Soroban. */
function resourceFeeOf(inner: Transaction): bigint {
  const ext = inner.toEnvelope().v1().tx().ext();
  return ext.switch() === 1 ? BigInt(ext.sorobanData().resourceFee().toString()) : 0n;
}

/** Base por operación del fee-bump; rechaza (FEE_TOO_HIGH) si supera 100000 o si la comisión es incoherente. */
export function feeBumpBase(inner: Transaction): bigint {
  const ops = BigInt(inner.operations.length);
  const fee = BigInt(inner.fee);
  const resourceFee = resourceFeeOf(inner);
  if (ops === 0n) throw new SponsorError('XDR_REJECTED', 'la tx interna no tiene operaciones');
  if (fee < resourceFee) throw new SponsorError('FEE_TOO_HIGH', 'la comisión total es menor que resourceFee');
  const inclusion = fee - resourceFee;
  const perOp = (inclusion + ops - 1n) / ops;
  const base = perOp > MIN_BASE_FEE ? perOp : MIN_BASE_FEE;
  if (base > MAX_BASE_FEE) throw new SponsorError('FEE_TOO_HIGH', `base ${base} supera el tope de ${MAX_BASE_FEE} stroops`);
  return base;
}

export interface Wrapped { feeBump: FeeBumpTransaction; innerHash: string }

/** Envuelve la tx interna firmada; innerHash se calcula desde esa tx, antes de envolverla. */
export function wrapFeeBump(signedXdr: string, sponsor: Keypair): Wrapped {
  const inner = TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET);
  if (!(inner instanceof Transaction)) throw new SponsorError('XDR_REJECTED', 'la tx interna no es una transacción v1');
  const innerHash = inner.hash().toString('hex');
  const base = feeBumpBase(inner);
  const feeBump = TransactionBuilder.buildFeeBumpTransaction(sponsor.publicKey(), String(base), inner, Networks.TESTNET);
  feeBump.sign(sponsor);
  return { feeBump, innerHash };
}
