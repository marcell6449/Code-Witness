// XDR reales de Trustless Work (packages/core/test/fixtures) firmados con una llave de prueba como clave de control.
import { readFileSync } from 'node:fs';
import { Keypair, Networks, Transaction, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import type { EscrowTerms } from '@code-witness/core';

const DIR = new URL('../../../packages/core/test/fixtures/', import.meta.url);

export const readCoreFixture = (name: string): string => readFileSync(new URL(name, DIR), 'utf8').trim();

interface Recorded { contractId: string; treasury: string; usdcSac: string; amount: string; escrow: EscrowTerms }
export const recorded = (): Recorded => JSON.parse(readCoreFixture('expected.json')) as Recorded;

/** Instante dentro de la vigencia de los XDR grabados (igual que en packages/core/test/fixtures.ts). */
export const WITHIN_LIFETIME_SECONDS = 1_796_243_600;

export function plain(envelope: string): Transaction {
  const tx = TransactionBuilder.fromXDR(envelope, Networks.TESTNET);
  if (!(tx instanceof Transaction)) throw new Error('se esperaba una transacción simple');
  return tx;
}

export function sign(envelope: string, ...signers: Keypair[]): string {
  const tx = plain(envelope);
  signers.forEach((signer) => tx.sign(signer));
  return tx.toXDR();
}

/** Copia del sobre con el cuerpo alterado (las firmas se pierden si se firma después). */
export function rewrite(envelope: string, change: (tx: xdr.Transaction) => void): string {
  const parsed = xdr.TransactionEnvelope.fromXDR(envelope, 'base64');
  change(parsed.v1().tx());
  return parsed.toXDR('base64');
}

/** Segundo argumento de fund_escrow: la estructura del escrow tal como la codifica TW. */
export function escrowArg(envelope: string): xdr.ScVal {
  const [operation] = plain(envelope).operations;
  if (operation?.type !== 'invokeHostFunction') throw new Error('no es invokeHostFunction');
  const value = operation.func.invokeContract().args()[1];
  if (value === undefined) throw new Error('fund_escrow sin argumento de escrow');
  return value;
}
