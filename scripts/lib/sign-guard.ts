// Control mínimo antes de que un script firme un XDR de Trustless Work: el servidor no es de confianza.
// Exige una transacción v1 sin firmas, del firmante esperado, con una sola invocación de contrato
// y, si se indica, dirigida al escrow esperado. La validación completa (§8) es la de xdr-guard.
import { Address, Keypair, Networks, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';

export class SignGuardError extends Error {
  constructor(readonly code: 'NOT_PLAIN_TX' | 'ALREADY_SIGNED' | 'WRONG_SOURCE' | 'WRONG_OPERATION' | 'WRONG_CONTRACT', detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'SignGuardError';
  }
}

function invokedContract(tx: Transaction): string {
  const [operation, ...rest] = tx.operations;
  if (!operation || rest.length > 0 || operation.type !== 'invokeHostFunction' || operation.source) {
    throw new SignGuardError('WRONG_OPERATION', 'se espera una sola invokeHostFunction sin origen propio');
  }
  if (operation.func.switch().name !== 'hostFunctionTypeInvokeContract') throw new SignGuardError('WRONG_OPERATION', 'no es una llamada a contrato');
  return Address.fromScAddress(operation.func.invokeContract().contractAddress()).toString();
}

/** Revisa el XDR y lo devuelve firmado por `signer`. `contractId` null solo para el deploy (llama a la fábrica). */
export function signChecked(unsignedXdr: string, signer: Keypair, contractId: string | null): string {
  const tx = TransactionBuilder.fromXDR(unsignedXdr, Networks.TESTNET);
  if (!(tx instanceof Transaction)) throw new SignGuardError('NOT_PLAIN_TX', 'llegó un sobre fee-bump');
  if (tx.signatures.length > 0) throw new SignGuardError('ALREADY_SIGNED', 'el XDR ya trae firmas');
  if (tx.source !== signer.publicKey()) throw new SignGuardError('WRONG_SOURCE', 'el origen no es el firmante esperado');
  const target = invokedContract(tx);
  if (contractId !== null && target !== contractId) throw new SignGuardError('WRONG_CONTRACT', 'la llamada no va al escrow esperado');
  tx.sign(signer);
  return tx.toXDR();
}
