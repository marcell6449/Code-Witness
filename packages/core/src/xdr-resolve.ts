// Validación del XDR de resolve-dispute antes de que firme el auditor.
import { Address, scValToBigInt, xdr } from '@stellar/stellar-sdk';
import { toStroops } from './canonical.ts';
import { ensure, guard, parseCall, sameXdr, scAddress, scU32, scVec, type ContractCall } from './xdr-call.ts';
import type { Distribution, ResolveExpected, XdrCheck } from './xdr-types.ts';

const FUNCTION = 'resolve_dispute';
const ARG_COUNT = 4;
const MAX_LIFETIME_SECONDS = 360;

function checkHeader(call: ContractCall, expected: ResolveExpected, nowSeconds: number): void {
  ensure(call.tx.signatures.length === 0, 'V1', 'el sobre ya trae firmas');
  ensure(call.tx.source === expected.resolver, 'V2', 'el origen no es el resolutor');
  ensure(call.tx.memo.type === 'none', 'V2', 'no se admite memo');
  const maxTime = Number(call.tx.timeBounds?.maxTime ?? 0);
  ensure(maxTime > nowSeconds && maxTime <= nowSeconds + MAX_LIFETIME_SECONDS, 'V2', 'maxTime ausente, vencido o demasiado lejano');
  ensure(Number(call.tx.fee) <= expected.maxFeeStroops, 'V2', 'comisión sobre el tope');
}

function amounts(value: xdr.ScVal): Map<string, bigint> {
  const entries = value.map() ?? [];
  const result = new Map(entries.map((e) => [Address.fromScAddress(e.key().address()).toString(), scValToBigInt(e.val())]));
  ensure(result.size === entries.length, 'V5', 'hay destinatarios duplicados');
  return result;
}

function checkDistributions(value: xdr.ScVal, wanted: Distribution[]): void {
  ensure(value.switch().name === 'scvMap', 'V5', 'las distribuciones no son un mapa');
  const found = amounts(value);
  ensure(found.size === wanted.length, 'V5', 'número de destinatarios distinto');
  for (const { address, amount } of wanted) {
    ensure(found.get(address) === toStroops(amount), 'V5', `distribución distinta para ${address}`);
  }
}

function checkResolveArgs(call: ContractCall, expected: ResolveExpected): void {
  const [resolver, feeAccount, indexes, distributions] = call.args;
  const complete = resolver !== undefined && feeAccount !== undefined && indexes !== undefined && distributions !== undefined;
  ensure(call.args.length === ARG_COUNT && complete, 'V5', 'número de argumentos distinto');
  ensure(sameXdr(resolver, scAddress(expected.resolver)), 'V5', 'resolutor distinto');
  ensure(sameXdr(feeAccount, scAddress(expected.feeAccount)), 'V5', 'cuenta de comisión distinta');
  ensure(sameXdr(indexes, scVec([scU32(expected.milestoneIndex)])), 'V5', 'hito distinto');
  checkDistributions(distributions, expected.distributions);
}

function checkResolveAuth(call: ContractCall): void {
  const [entry, ...others] = call.auth;
  ensure(entry !== undefined && others.length === 0, 'V6', 'se exige exactamente una autorización');
  ensure(entry.credentials().switch().name === 'sorobanCredentialsSourceAccount', 'V6', 'solo se admite la credencial del origen');
  const root = entry.rootInvocation();
  ensure(root.subInvocations().length === 0, 'V6', 'no se admiten sub-invocaciones');
  const authorized = root.function();
  ensure(authorized.switch().name === 'sorobanAuthorizedFunctionTypeContractFn', 'V6', 'la raíz no es una llamada a contrato');
  const node = authorized.contractFn();
  const sameTarget = Address.fromScAddress(node.contractAddress()).toString() === call.contractId && node.functionName().toString() === FUNCTION;
  const args = node.args();
  const sameArgs = args.length === call.args.length && call.args.every((value, i) => args[i] !== undefined && sameXdr(args[i], value));
  ensure(sameTarget && sameArgs, 'V6', 'la autorización no coincide con la operación');
}

export function checkResolveXdr(envelope: string, expected: ResolveExpected, nowSeconds: number): XdrCheck {
  const summary = { action: 'resolve', contractId: expected.contractId, milestoneIndex: String(expected.milestoneIndex) };
  return guard('V5', summary, () => {
    const call = parseCall(envelope);
    checkHeader(call, expected, nowSeconds);
    ensure(call.contractId === expected.contractId, 'V4', 'el contrato no es el fijado');
    ensure(call.functionName === FUNCTION, 'V4', `función no permitida: ${call.functionName}`);
    checkResolveArgs(call, expected);
    checkResolveAuth(call);
  });
}
