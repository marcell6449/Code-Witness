// Decodificación, validación xdr-guard (V1-V6) y verificación V10 tras signXdr para fund/approve en navegador (§8).
import { createXdrGuard, fromStroops, type FundExpected, type XdrCheck } from '@code-witness/core';
import { Address, Keypair, Networks, scValToNative, Transaction, TransactionBuilder, xdr } from '@stellar/stellar-sdk';

export class FundXdrError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'FundXdrError';
  }
}

export interface DecodedFundMilestone { amountUsdc: string; receiver: string; approvalsTarget: number }

export interface FundSummary {
  action: 'fund'; contractId: string; functionName: string; source: string; sequence: string;
  amountUsdc: string; feeStroops: string; authCount: number; milestones: DecodedFundMilestone[];
}

export interface ApproveSummary {
  action: 'approve'; contractId: string; functionName: string; source: string; milestoneIndexes: number[]; feeStroops: string;
}

export type GuardOutcome =
  | { status: 'unvalidated'; label: 'SIN VALIDAR'; check: null }
  | { status: 'validated'; label: string; check: XdrCheck }
  | { status: 'rejected'; label: string; check: XdrCheck };

function parseV1Tx(envelope: string): Transaction {
  try {
    const tx = TransactionBuilder.fromXDR(envelope, Networks.TESTNET);
    if (!(tx instanceof Transaction) || tx.toEnvelope().switch().name !== 'envelopeTypeTx') {
      throw new FundXdrError('NOT_V1', 'se esperaba una transacción v1');
    }
    return tx;
  } catch (error) {
    if (error instanceof FundXdrError) throw error;
    throw new FundXdrError('INVALID_XDR', 'no se pudo decodificar el XDR');
  }
}

function contractOp(tx: Transaction) {
  const [op, ...rest] = tx.operations;
  if (!op || rest.length > 0 || op.type !== 'invokeHostFunction' || op.func.switch().name !== 'hostFunctionTypeInvokeContract') {
    throw new FundXdrError('INVALID_OP', 'se esperaba una única operación invokeContract');
  }
  if (op.source && op.source !== tx.source) throw new FundXdrError('INVALID_OP', 'la operación declara un origen distinto');
  return op;
}

function readAmount(arg: xdr.ScVal | undefined): string {
  if (!arg) return 'desconocido';
  const raw: unknown = scValToNative(arg);
  return typeof raw === 'bigint' ? fromStroops(raw) : String(raw);
}

function decodeEscrowMilestones(arg: xdr.ScVal | undefined): DecodedFundMilestone[] {
  if (!arg) return [];
  const raw: unknown = scValToNative(arg);
  if (typeof raw !== 'object' || raw === null || !('milestones' in raw)) return [];
  const list = (raw as { milestones?: unknown }).milestones;
  if (!Array.isArray(list)) return [];
  return list.map((item: unknown) => {
    const m = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
    const app = (typeof m['approvals'] === 'object' && m['approvals'] !== null ? m['approvals'] : {}) as Record<string, unknown>;
    return {
      amountUsdc: typeof m['amount'] === 'bigint' ? fromStroops(m['amount']) : String(m['amount'] ?? ''),
      receiver: String(m['receiver'] ?? ''),
      approvalsTarget: Number(app['target'] ?? 1),
    };
  });
}

export function decodeFundSummary(unsignedXdr: string): FundSummary {
  const tx = parseV1Tx(unsignedXdr);
  const op = contractOp(tx);
  const invoke = op.func.invokeContract();
  return {
    action: 'fund', contractId: Address.fromScAddress(invoke.contractAddress()).toString(),
    functionName: invoke.functionName().toString(), source: tx.source, sequence: tx.sequence,
    amountUsdc: readAmount(invoke.args()[2]), feeStroops: tx.fee, authCount: op.auth?.length ?? 0,
    milestones: decodeEscrowMilestones(invoke.args()[1]),
  };
}

export function decodeApproveSummary(unsignedXdr: string): ApproveSummary {
  const tx = parseV1Tx(unsignedXdr);
  const op = contractOp(tx);
  const invoke = op.func.invokeContract();
  const rawIdx: unknown = invoke.args()[0] ? scValToNative(invoke.args()[0]) : [];
  return {
    action: 'approve', contractId: Address.fromScAddress(invoke.contractAddress()).toString(),
    functionName: invoke.functionName().toString(), source: tx.source,
    milestoneIndexes: Array.isArray(rawIdx) ? rawIdx.map((n) => Number(n)) : [], feeStroops: tx.fee,
  };
}

export async function validateFundBeforeSign(
  unsignedXdr: string,
  expected: FundExpected | null,
  deps: { horizonUrl: string; fetch?: typeof fetch; nowSeconds?: () => number },
): Promise<GuardOutcome> {
  if (expected === null) return { status: 'unvalidated', label: 'SIN VALIDAR', check: null };
  const check = await createXdrGuard({ fetch: deps.fetch, nowSeconds: deps.nowSeconds }).validateXdr(unsignedXdr, { ...expected, horizonUrl: deps.horizonUrl });
  return check.ok
    ? { status: 'validated', label: check.summary['layers'] ?? 'V1-V6', check }
    : { status: 'rejected', label: check.layer, check };
}

const bytesToHex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

function assertSameBody(before: Transaction, after: Transaction): void {
  if (before.signatures.length > 0) throw new FundXdrError('ALREADY_SIGNED', 'el XDR original ya tenía firmas');
  const bBody = before.toEnvelope().v1().tx();
  const aBody = after.toEnvelope().v1().tx();
  const sameHeader = before.source === after.source && before.sequence === after.sequence && before.fee === after.fee
    && bBody.memo().toXDR('base64') === aBody.memo().toXDR('base64')
    && bBody.cond().toXDR('base64') === aBody.cond().toXDR('base64')
    && bBody.ext().toXDR('base64') === aBody.ext().toXDR('base64');
  if (!sameHeader) throw new FundXdrError('BODY_CHANGED', 'signXdr alteró la cabecera de la transacción');
}

function validAuthCredential(entry: xdr.SorobanAuthorizationEntry, expectedSource: string): boolean {
  const cred = entry.credentials();
  if (cred.switch().name === 'sorobanCredentialsSourceAccount') return true;
  if (cred.switch().name !== 'sorobanCredentialsAddress') return false;
  const addr = Address.fromScAddress(cred.address().address()).toString();
  return addr === expectedSource && cred.address().signature().switch().name !== 'scvVoid';
}

function assertSameInvocation(before: Transaction, after: Transaction): void {
  const opB = contractOp(before);
  const opA = contractOp(after);
  if ((opB.source ?? before.source) !== (opA.source ?? after.source) || opB.func.toXDR('base64') !== opA.func.toXDR('base64')) {
    throw new FundXdrError('CALL_CHANGED', 'signXdr alteró el contrato, función, origen o argumentos');
  }
  const authB = opB.auth ?? [];
  const authA = opA.auth ?? [];
  const sameAuth = authB.length === authA.length && authB.every((entry, i) => {
    const other = authA[i];
    return other !== undefined
      && entry.rootInvocation().toXDR('base64') === other.rootInvocation().toXDR('base64')
      && validAuthCredential(other, before.source);
  });
  if (!sameAuth) throw new FundXdrError('AUTH_CHANGED', 'signXdr alteró las autorizaciones o credenciales');
}

export function verifySignedPreservesBody(unsignedXdr: string, signedXdr: string, controlPubkey?: string): { innerHash: string } {
  const before = parseV1Tx(unsignedXdr);
  const after = parseV1Tx(signedXdr);
  assertSameBody(before, after);
  assertSameInvocation(before, after);
  const [sig, ...extra] = after.signatures;
  if (!sig || extra.length > 0) throw new FundXdrError('SIG_COUNT', 'el XDR firmado debe traer exactamente una firma de sobre');
  const hash = after.hash();
  if (controlPubkey) {
    const key = Keypair.fromPublicKey(controlPubkey);
    const hintOk = sig.hint().length === key.signatureHint().length && sig.hint().every((b, i) => b === key.signatureHint()[i]);
    if (!hintOk || !key.verify(hash, sig.signature())) throw new FundXdrError('SIG_INVALID', 'la firma no corresponde a la clave de control');
  }
  return { innerHash: bytesToHex(hash) };
}
