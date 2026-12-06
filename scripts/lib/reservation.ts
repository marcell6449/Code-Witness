// Decisión de scripts/resolve-reservation.ts (CLAUDE.md §7 G5): ante resultado incierto se consulta por hash.
// Solo se libera con prueba de fallo o de vencimiento sin inclusión; un NOT_FOUND del RPC no prueba nada
// por sí solo (puede estar fuera de su retención): se confirma en Horizon y, si no se puede, el bloqueo sigue.
import { rpc } from '@stellar/stellar-sdk';

export type Lookup ='SUCCESS' | 'FAILED' | 'NOT_FOUND' | 'ERROR';
export type Decision = { action: 'consume' | 'release' | 'keep'; reason: string };

export interface Evidence { rpc: Lookup; horizon: Lookup; nowSeconds: number; maxTime: number | null }

/** Margen tras maxTime para que el último ledger posible se cierre y Horizon lo indexe. */
export const EXPIRY_MARGIN_SECONDS = 60;

export function decide(evidence: Evidence): Decision {
  const { rpc, horizon } = evidence;
  if (rpc === 'SUCCESS' || horizon === 'SUCCESS') return { action: 'consume', reason: 'la tx se incluyó con éxito' };
  if (rpc === 'FAILED' || horizon === 'FAILED') return { action: 'release', reason: 'la tx se incluyó y falló' };
  if (rpc === 'ERROR' || horizon === 'ERROR') return { action: 'keep', reason: 'no se pudo consultar la red: el bloqueo sigue' };
  if (evidence.maxTime === null) return { action: 'keep', reason: 'sin maxTime en el XDR guardado: no se puede probar el vencimiento' };
  if (evidence.nowSeconds > evidence.maxTime + EXPIRY_MARGIN_SECONDS) return { action: 'release', reason: 'venció su maxTime sin incluirse (RPC y Horizon sin la tx)' };
  return { action: 'keep', reason: 'aún puede incluirse: esperar a que venza maxTime' };
}

/** maxTime del XDR guardado (de la tx interna si es fee-bump); null si no tiene. */
export function maxTimeOf(envelope: { timeBounds?: { maxTime: string } | undefined; innerTransaction?: { timeBounds?: { maxTime: string } | undefined } }): number | null {
  const bounds = envelope.innerTransaction?.timeBounds ?? envelope.timeBounds;
  const value = bounds === undefined ? 0 : Number(bounds.maxTime);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

/** Stellar RPC por hash; NOT_FOUND no prueba nada por sí solo (retención) y un fallo de consulta es ERROR. */
export async function rpcLookup(rpcUrl: string, txHash: string): Promise<Lookup> {
  try {
    const found = await new rpc.Server(rpcUrl).getTransaction(txHash);
    if (found.status === rpc.Api.GetTransactionStatus.SUCCESS) return 'SUCCESS';
    if (found.status === rpc.Api.GetTransactionStatus.FAILED) return 'FAILED';
    return 'NOT_FOUND';
  } catch {
    return 'ERROR';
  }
}

export function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`falta la variable ${name} en scripts/.env`);
  return value;
}

/** Horizon: 404 → NOT_FOUND; successful true/false; cualquier otra cosa → ERROR. */
export async function horizonLookup(horizonUrl: string, txHash: string, fetcher: typeof fetch = fetch): Promise<Lookup> {
  try {
    const response = await fetcher(`${horizonUrl}/transactions/${encodeURIComponent(txHash)}`, { signal: AbortSignal.timeout(15_000) });
    if (response.status === 404) return 'NOT_FOUND';
    if (!response.ok) return 'ERROR';
    const body = (await response.json()) as { successful?: unknown };
    return body.successful === true ? 'SUCCESS' : body.successful === false ? 'FAILED' : 'ERROR';
  } catch {
    return 'ERROR';
  }
}
