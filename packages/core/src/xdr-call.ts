// Decodificación estricta de un sobre con una única invocación de contrato, y constructores ScVal.
import { Address, Networks, Transaction, TransactionBuilder, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import type { XdrCheck, XdrLayer } from './xdr-types.ts';

export class Rejection extends Error {
  constructor(readonly layer: XdrLayer, detail: string) {
    super(detail);
  }
}

export function ensure(condition: boolean, layer: XdrLayer, detail: string): asserts condition {
  if (!condition) throw new Rejection(layer, detail);
}

export interface ContractCall {
  tx: Transaction; contractId: string; functionName: string;
  args: xdr.ScVal[]; auth: xdr.SorobanAuthorizationEntry[];
}

export function parseCall(envelope: string): ContractCall {
  const tx = TransactionBuilder.fromXDR(envelope, Networks.TESTNET);
  ensure(tx instanceof Transaction, 'V1', 'el sobre no es una transacción v1');
  const [operation, ...others] = tx.operations;
  ensure(others.length === 0 && operation?.type === 'invokeHostFunction', 'V3', 'se exige una sola operación invokeHostFunction');
  ensure(!operation.source || operation.source === tx.source, 'V3', 'la operación declara otro origen');
  ensure(operation.func.switch().name === 'hostFunctionTypeInvokeContract', 'V3', 'la función no es invokeContract');
  const invocation = operation.func.invokeContract();
  return {
    tx,
    contractId: Address.fromScAddress(invocation.contractAddress()).toString(),
    functionName: invocation.functionName().toString(),
    args: invocation.args(),
    auth: operation.auth ?? [],
  };
}

export const scString = (value: string): xdr.ScVal => xdr.ScVal.scvString(value);
export const scAddress = (value: string): xdr.ScVal => new Address(value).toScVal();
export const scU32 = (value: number): xdr.ScVal => xdr.ScVal.scvU32(value);
export const scBool = (value: boolean): xdr.ScVal => xdr.ScVal.scvBool(value);
export const scI128 = (value: bigint): xdr.ScVal => nativeToScVal(value, { type: 'i128' });
export const scVec = (items: xdr.ScVal[]): xdr.ScVal => xdr.ScVal.scvVec(items);

export function scStruct(fields: Record<string, xdr.ScVal>): xdr.ScVal {
  const entries = Object.entries(fields).sort(([a], [b]) => (a < b ? -1 : 1));
  return xdr.ScVal.scvMap(entries.map(([key, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val })));
}

export const sameXdr = (a: xdr.ScVal, b: xdr.ScVal): boolean => a.toXDR('base64') === b.toXDR('base64');

function mapDifference(actual: xdr.ScMapEntry[], expected: xdr.ScMapEntry[], path: string): string {
  if (actual.length !== expected.length) return `${path} (número de claves)`;
  for (const [index, entry] of expected.entries()) {
    const found = actual[index];
    if (!found || !sameXdr(found.key(), entry.key())) return `${path} (claves)`;
    if (!sameXdr(found.val(), entry.val())) return difference(found.val(), entry.val(), `${path}.${String(entry.key().value())}`);
  }
  return path;
}

/** Ruta del primer valor distinto entre dos ScVal que ya se sabe que difieren. */
export function difference(actual: xdr.ScVal, expected: xdr.ScVal, path: string): string {
  const kind = expected.switch().name;
  if (actual.switch().name !== kind) return `${path} (tipo)`;
  if (kind === 'scvMap') return mapDifference(actual.map() ?? [], expected.map() ?? [], path);
  if (kind !== 'scvVec') return path;
  const [found, wanted] = [actual.vec() ?? [], expected.vec() ?? []];
  if (found.length !== wanted.length) return `${path} (longitud)`;
  for (const [index, item] of wanted.entries()) {
    const other = found[index];
    if (other && !sameXdr(other, item)) return difference(other, item, `${path}[${index}]`);
  }
  return path;
}

/** V6 de una llamada firmada solo por su origen: una autorización, credencial del origen, misma invocación y sin sub-invocaciones. */
export function checkSourceAuth(call: ContractCall): void {
  const [entry, ...others] = call.auth;
  ensure(entry !== undefined && others.length === 0, 'V6', 'se exige exactamente una autorización');
  ensure(entry.credentials().switch().name === 'sorobanCredentialsSourceAccount', 'V6', 'solo se admite la credencial del origen');
  const root = entry.rootInvocation();
  ensure(root.subInvocations().length === 0, 'V6', 'no se admiten sub-invocaciones');
  const authorized = root.function();
  ensure(authorized.switch().name === 'sorobanAuthorizedFunctionTypeContractFn', 'V6', 'la raíz no es una llamada a contrato');
  const node = authorized.contractFn();
  const sameTarget = Address.fromScAddress(node.contractAddress()).toString() === call.contractId && node.functionName().toString() === call.functionName;
  const args = node.args();
  const sameArgs = args.length === call.args.length && call.args.every((value, i) => args[i] !== undefined && sameXdr(args[i], value));
  ensure(sameTarget && sameArgs, 'V6', 'la autorización no coincide con la operación');
}

export function guard(layer: XdrLayer, summary: Record<string, string>, checks: () => void): XdrCheck {
  try {
    checks();
    return { ok: true, summary };
  } catch (error) {
    if (error instanceof Rejection) return { ok: false, layer: error.layer, detail: error.message };
    const reason = error instanceof Error ? error.message : String(error);
    return { ok: false, layer, detail: `no decodificable: ${reason}` };
  }
}
