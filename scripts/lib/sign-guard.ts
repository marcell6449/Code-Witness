// Control mínimo antes de que un script firme un XDR de Trustless Work: el servidor no es de confianza.
// Exige una transacción v1 sin firmas, precondición de tiempo acotada, comisiones acotadas,
// una sola invocación de contrato al escrow esperado y autorizaciones coherentes.
import { Address, Keypair, Networks, Transaction, TransactionBuilder, type xdr } from '@stellar/stellar-sdk';

const MAX_FEE_STROOPS = 2_010_000n;
const MAX_INCLUSION_FEE_STROOPS = 10_000n;
const MAX_RESOURCE_FEE_STROOPS = 2_000_000n;
const MAX_LIFETIME_SECONDS = 330n;
const SOROBAN_EXT = 1;

export class SignGuardError extends Error {
  constructor(
    readonly code: 'NOT_PLAIN_TX' | 'ALREADY_SIGNED' | 'WRONG_SOURCE' | 'WRONG_OPERATION' | 'WRONG_CONTRACT' | 'BAD_HEADER' | 'BAD_AUTH',
    detail: string,
  ) {
    super(`${code}: ${detail}`);
    this.name = 'SignGuardError';
  }
}

function checkHeader(tx: Transaction, nowSeconds: number): void {
  const body = tx.toEnvelope().v1().tx();
  if (body.memo().switch().name !== 'memoNone') throw new SignGuardError('BAD_HEADER', 'memo no permitido');
  const cond = body.cond();
  if (cond.switch().name !== 'precondTime') throw new SignGuardError('BAD_HEADER', 'se exige precondTime');
  const bounds = cond.timeBounds();
  const maxTime = BigInt(bounds.maxTime().toString());
  const now = BigInt(nowSeconds);
  if (BigInt(bounds.minTime().toString()) !== 0n || maxTime <= now || maxTime > now + MAX_LIFETIME_SECONDS) {
    throw new SignGuardError('BAD_HEADER', 'ventana de tiempo inválida o vencida');
  }
  const ext = body.ext();
  const fee = BigInt(tx.fee);
  if (ext.switch() === SOROBAN_EXT) {
    const resFee = BigInt(ext.sorobanData().resourceFee().toString());
    if (resFee < 0n || resFee > MAX_RESOURCE_FEE_STROOPS || fee < resFee || fee - resFee > MAX_INCLUSION_FEE_STROOPS) {
      throw new SignGuardError('BAD_HEADER', 'comisión o resourceFee sobre el tope');
    }
  } else if (fee > MAX_FEE_STROOPS) {
    throw new SignGuardError('BAD_HEADER', 'comisión sobre el tope');
  }
}

function checkAuth(auth: readonly xdr.SorobanAuthorizationEntry[], ic: xdr.InvokeContractArgs, fnName: string): void {
  if (auth.length > 1) throw new SignGuardError('BAD_AUTH', 'más de una autorización');
  const entry = auth[0];
  if (!entry) return;
  if (entry.credentials().switch().name !== 'sorobanCredentialsSourceAccount') {
    throw new SignGuardError('BAD_AUTH', 'solo se admite sorobanCredentialsSourceAccount');
  }
  const root = entry.rootInvocation();
  const rootFn = root.function();
  const sameRoot = rootFn.switch().name === 'sorobanAuthorizedFunctionTypeContractFn'
    && rootFn.contractFn().toXDR('base64') === ic.toXDR('base64');
  if (!sameRoot) throw new SignGuardError('BAD_AUTH', 'la autorización no coincide con la invocación');
  if (fnName !== 'fund_escrow' && root.subInvocations().length > 0) {
    throw new SignGuardError('BAD_AUTH', 'sub-invocaciones no permitidas fuera de fund_escrow');
  }
}

function invokedContract(tx: Transaction, expectedFn?: string): string {
  const [operation, ...rest] = tx.operations;
  if (!operation || rest.length > 0 || operation.type !== 'invokeHostFunction' || operation.source) {
    throw new SignGuardError('WRONG_OPERATION', 'se espera una sola invokeHostFunction sin origen propio');
  }
  if (operation.func.switch().name !== 'hostFunctionTypeInvokeContract') throw new SignGuardError('WRONG_OPERATION', 'no es una llamada a contrato');
  const ic = operation.func.invokeContract();
  const fnName = ic.functionName().toString();
  if (expectedFn && fnName !== expectedFn) throw new SignGuardError('WRONG_OPERATION', `función inesperada: ${fnName}`);
  checkAuth(operation.auth ?? [], ic, fnName);
  return Address.fromScAddress(ic.contractAddress()).toString();
}

/** Revisa el XDR y lo devuelve firmado por `signer`. `contractId` null solo para el deploy (llama a la fábrica). */
export function signChecked(unsignedXdr: string, signer: Keypair, contractId: string | null, expectedFn?: string, nowSeconds = Math.floor(Date.now() / 1000)): string {
  const tx = TransactionBuilder.fromXDR(unsignedXdr, Networks.TESTNET);
  if (!(tx instanceof Transaction) || tx.toEnvelope().switch().name !== 'envelopeTypeTx') {
    throw new SignGuardError('NOT_PLAIN_TX', 'llegó un sobre distinto de transacción v1');
  }
  if (tx.signatures.length > 0) throw new SignGuardError('ALREADY_SIGNED', 'el XDR ya trae firmas');
  if (tx.source !== signer.publicKey()) throw new SignGuardError('WRONG_SOURCE', 'el origen no es el firmante esperado');
  checkHeader(tx, nowSeconds);
  const target = invokedContract(tx, expectedFn);
  if (contractId !== null && target !== contractId) throw new SignGuardError('WRONG_CONTRACT', 'la llamada no va al escrow esperado');
  tx.sign(signer);
  return tx.toXDR();
}
