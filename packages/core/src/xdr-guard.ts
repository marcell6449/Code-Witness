// xdr-guard (CLAUDE.md §8): puro, corre en navegador y Node. validateXdr aplica V1-V8 antes de
// firmar; validateSigned aplica V10 tras firmar. V9 (mostrar y confirmar) es de la interfaz.
import { guard, parseCall, Rejection } from './xdr-call.ts';
import { checkHeader } from './xdr-header.ts';
import { checkCall, summarize } from './xdr-invocation.ts';
import { createRpcReader, type RpcReader } from './xdr-rpc.ts';
import { checkControlSignature, checkSigned, withoutSignatures } from './xdr-signed.ts';
import { checkFootprint, checkSimulation } from './xdr-simulation.ts';
import { checkEscrowState } from './xdr-state.ts';
import type { XdrCheck, XdrExpected, XdrGuard, XdrLayer } from './xdr-types.ts';

const DEFAULT_TIMEOUT_MS = 15_000;
const SEQUENCE_PATTERN = /^\d+$/;

/** Estado leído por el propio navegador, nunca entregado por apps/api. */
export interface ChainState { accountSequence: bigint; nowSeconds: number }

/** V1-V6, sin red. */
export function checkTransaction(envelope: string, expected: XdrExpected, chain: ChainState): XdrCheck {
  const summary = { ...summarize(expected), layers: 'V1-V6' };
  return guard('V1', summary, () => {
    const call = parseCall(envelope);
    checkHeader(call.tx, { source: expected.treasury, sequence: chain.accountSequence + 1n, nowSeconds: chain.nowSeconds });
    checkCall(call, expected);
  });
}

/** Patrocinio (apps/api): una sola firma válida de la clave de control y V1-V6 sobre la tx interna. */
export function checkSignedEnvelope(signed: string, expected: XdrExpected, chain: ChainState): XdrCheck {
  const signature = guard('V1', {}, () => checkControlSignature(signed, expected.controlPubkey, 'V1'));
  return signature.ok ? checkTransaction(withoutSignatures(signed), expected, chain) : signature;
}

export interface GuardDeps { fetch?: typeof fetch; nowSeconds?: () => number; timeoutMs?: number; rpc?: RpcReader }

async function accountSequence(expected: XdrExpected, deps: GuardDeps): Promise<bigint> {
  const send = deps.fetch ?? fetch;
  const url = `${expected.horizonUrl}/accounts/${encodeURIComponent(expected.treasury)}`;
  const response = await send(url, { signal: AbortSignal.timeout(deps.timeoutMs ?? DEFAULT_TIMEOUT_MS) });
  if (!response.ok) throw new Rejection('V2', `Horizon respondió ${response.status} al leer la secuencia`);
  const body: unknown = await response.json();
  const sequence = typeof body === 'object' && body !== null && 'sequence' in body ? body.sequence : undefined;
  if (typeof sequence !== 'string' || !SEQUENCE_PATTERN.test(sequence)) throw new Rejection('V2', 'Horizon devolvió una secuencia inválida');
  return BigInt(sequence);
}

const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Ejecuta una lectura de red de la capa dada con tiempo límite; todo fallo es rechazo de esa capa. */
async function read<T>(layer: XdrLayer, timeoutMs: number, task: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Rejection(layer, `sin respuesta en ${timeoutMs} ms`)), timeoutMs);
  });
  try {
    return await Promise.race([task(), timeout]);
  } catch (error) {
    throw error instanceof Rejection ? error : new Rejection(layer, `no se pudo leer el estado on-chain: ${reason(error)}`);
  } finally {
    clearTimeout(timer);
  }
}

const failure = (error: unknown): XdrCheck => (error instanceof Rejection
  ? { ok: false, layer: error.layer, detail: error.message }
  : { ok: false, layer: 'V1', detail: `error inesperado: ${reason(error)}` });

async function validateOnChain(envelope: string, expected: XdrExpected, deps: Required<Pick<GuardDeps, 'rpc' | 'nowSeconds'>> & GuardDeps): Promise<XdrCheck> {
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const sequence = await read('V2', timeoutMs, () => accountSequence(expected, deps));
  const offline = checkTransaction(envelope, expected, { accountSequence: sequence, nowSeconds: deps.nowSeconds() });
  if (!offline.ok) return offline;
  const escrow = await read('V7', timeoutMs, () => deps.rpc.readEscrow(expected));
  const simulation = await read('V8', timeoutMs, () => deps.rpc.simulate(envelope, expected));
  return guard('V7', { ...offline.summary, layers: 'V1-V8' }, () => {
    checkEscrowState(escrow, expected);
    const call = parseCall(envelope);
    checkFootprint(call, expected);
    checkSimulation(call, simulation, expected);
  });
}

export function createXdrGuard(deps: GuardDeps = {}): XdrGuard {
  const full = { ...deps, rpc: deps.rpc ?? createRpcReader(), nowSeconds: deps.nowSeconds ?? (() => Math.floor(Date.now() / 1000)) };
  const validateXdr = async (envelope: string, expected: XdrExpected): Promise<XdrCheck> => {
    try {
      return await validateOnChain(envelope, expected, full);
    } catch (error) {
      return failure(error);
    }
  };
  return {
    validateXdr,
    validateSigned: async (unsignedXdr, signedXdr, expected) => {
      const reviewed = await validateXdr(unsignedXdr, expected);
      if (!reviewed.ok) return reviewed;
      return guard('V10', { ...reviewed.summary, layers: 'V1-V8, V10' }, () => checkSigned(unsignedXdr, signedXdr, expected));
    },
  };
}
