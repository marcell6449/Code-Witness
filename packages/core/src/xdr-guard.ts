// xdr-guard (CLAUDE.md §8): puro, corre en navegador y Node. Implementa V1-V6.
// V7, V8 y V10 son del bloque 5; mientras tanto validateSigned rechaza siempre (fail-closed).
import { guard, parseCall, Rejection } from './xdr-call.ts';
import { checkHeader } from './xdr-header.ts';
import { checkCall, summarize } from './xdr-invocation.ts';
import type { XdrCheck, XdrExpected, XdrGuard } from './xdr-types.ts';

const IMPLEMENTED_LAYERS = 'V1-V6';
const DEFAULT_TIMEOUT_MS = 15_000;
const SEQUENCE_PATTERN = /^\d+$/;

/** Estado leído por el propio navegador, nunca entregado por apps/api. */
export interface ChainState { accountSequence: bigint; nowSeconds: number }

export function checkTransaction(envelope: string, expected: XdrExpected, chain: ChainState): XdrCheck {
  const summary = { ...summarize(expected), layers: IMPLEMENTED_LAYERS };
  return guard('V1', summary, () => {
    const call = parseCall(envelope);
    checkHeader(call.tx, { source: expected.treasury, sequence: chain.accountSequence + 1n, nowSeconds: chain.nowSeconds });
    checkCall(call, expected);
  });
}

export interface GuardDeps { fetch?: typeof fetch; nowSeconds?: () => number; timeoutMs?: number }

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

const failure = (error: unknown): XdrCheck => (error instanceof Rejection
  ? { ok: false, layer: error.layer, detail: error.message }
  : { ok: false, layer: 'V2', detail: `no se pudo leer el estado de la cuenta: ${error instanceof Error ? error.message : String(error)}` });

export function createXdrGuard(deps: GuardDeps = {}): XdrGuard {
  const now = deps.nowSeconds ?? (() => Math.floor(Date.now() / 1000));
  return {
    validateXdr: async (envelope, expected) => {
      try {
        const sequence = await accountSequence(expected, deps);
        return checkTransaction(envelope, expected, { accountSequence: sequence, nowSeconds: now() });
      } catch (error) {
        return failure(error);
      }
    },
    validateSigned: async () => ({ ok: false, layer: 'V10', detail: 'V10 aún no implementada (bloque 5): no se envía nada firmado' }),
  };
}
