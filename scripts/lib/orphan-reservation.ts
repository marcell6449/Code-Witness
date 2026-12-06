// Reserva huérfana (CLAUDE.md §7 G5): se reservó y no quedó fila en escrow_actions, así que no hay hash que
// consultar. La compuerta no envía sin guardar antes el tx_hash; aun así solo se libera con prueba en la red:
// el hito sin liberar, RPC y Horizon pasada la ventana de vencimiento y ninguna tx de AGENT sin explicar.
import type { Decision } from './reservation.ts';

/** Muy por encima del maxTime del XDR de TW (~300 s, E8) más los plazos de la compuerta. */
export const ORPHAN_MIN_AGE_SECONDS = 900;
/** Tolerancia entre el reloj de la BD y el de los ledgers. */
const CLOCK_SKEW_SECONDS = 60;
const PAGE_SIZE = 200;
const MAX_PAGES = 5;
const TIMEOUT_MS = 15_000;

export type AgentScan = { status: 'complete'; horizonClosedAt: number; unexplained: string[] } | { status: 'incomplete' | 'error' };

export interface OrphanEvidence { reservedAt: number; released: boolean | null; rpcCloseTime: number | null; scan: AgentScan }

const keep = (reason: string): Decision => ({ action: 'keep', reason });

export function decideOrphan({ reservedAt, released, rpcCloseTime, scan }: OrphanEvidence): Decision {
  if (released === true) return { action: 'consume', reason: 'el hito ya figura liberado en el escrow' };
  if (released === null) return keep('no se pudo leer el escrow');
  if (rpcCloseTime === null) return keep('RPC no respondió');
  if (scan.status !== 'complete') return keep(scan.status === 'error' ? 'Horizon no respondió o respondió mal' : 'el historial de AGENT no se pudo agotar');
  if (Math.min(rpcCloseTime, scan.horizonClosedAt) <= reservedAt + ORPHAN_MIN_AGE_SECONDS) {
    return keep(`aún no pasan ${ORPHAN_MIN_AGE_SECONDS} s de ledgers desde la reserva`);
  }
  if (scan.unexplained.length > 0) return keep(`hay tx de AGENT sin explicar, revisar a mano: ${scan.unexplained.join(', ')}`);
  return { action: 'release', reason: 'vencida la ventana sin liberación ni tx de AGENT sin explicar' };
}

class ScanError extends Error {}

interface HorizonTx { hash: string; source: string; successful: boolean; at: number }

const record = (value: unknown): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null) throw new ScanError('objeto esperado');
  return value as Record<string, unknown>;
};

function seconds(value: unknown): number {
  const parsed = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  if (!Number.isFinite(parsed)) throw new ScanError('fecha mal formada');
  return Math.floor(parsed / 1000);
}

function toTx(value: unknown): HorizonTx {
  const row = record(value);
  const { hash, source_account: source, successful } = row;
  if (typeof hash !== 'string' || typeof source !== 'string' || typeof successful !== 'boolean') throw new ScanError('tx mal formada');
  return { hash, source, successful, at: seconds(row['created_at']) };
}

async function getJson(fetcher: typeof fetch, url: string): Promise<Record<string, unknown>> {
  const response = await fetcher(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new ScanError(`HTTP ${response.status}`);
  return record(await response.json());
}

async function readPage(fetcher: typeof fetch, url: string): Promise<{ txs: HorizonTx[]; next: unknown }> {
  const body = await getJson(fetcher, url);
  const records = record(body['_embedded'])['records'];
  if (!Array.isArray(records)) throw new ScanError('sin records');
  const next = records.length < PAGE_SIZE ? null : record(record(body['_links'])['next'])['href'];
  return { txs: records.map(toTx), next };
}

export interface ScanInput { horizonUrl: string; agent: string; since: number; known: ReadonlySet<string>; fetcher?: typeof fetch }

function nextUrl(next: unknown, horizonUrl: string): string {
  if (typeof next !== 'string' || new URL(next).origin !== new URL(horizonUrl).origin) throw new ScanError('enlace de página inválido');
  return next;
}

/** Tx exitosas con AGENT como origen desde la reserva, de la más nueva a la más vieja; null si no se agotan. */
async function recentTxs(input: ScanInput, fetcher: typeof fetch): Promise<HorizonTx[] | null> {
  const from = input.since - CLOCK_SKEW_SECONDS;
  let url = `${input.horizonUrl}/accounts/${encodeURIComponent(input.agent)}/transactions?order=desc&limit=${PAGE_SIZE}`;
  const found: HorizonTx[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const { txs, next } = await readPage(fetcher, url);
    found.push(...txs.filter((tx) => tx.at >= from && tx.successful && tx.source === input.agent));
    if (next === null || txs.some((tx) => tx.at < from)) return found;
    url = nextUrl(next, input.horizonUrl);
  }
  return null;
}

export async function scanAgentPayments(input: ScanInput): Promise<AgentScan> {
  const fetcher = input.fetcher ?? fetch;
  try {
    // La raíz se lee antes: el historial leído después cubre al menos hasta ese ledger.
    const horizonClosedAt = seconds((await getJson(fetcher, input.horizonUrl))['history_latest_ledger_closed_at']);
    const txs = await recentTxs(input, fetcher);
    if (txs === null) return { status: 'incomplete' };
    return { status: 'complete', horizonClosedAt, unexplained: txs.map((tx) => tx.hash).filter((hash) => !input.known.has(hash)) };
  } catch {
    return { status: 'error' }; // cualquier fallo de lectura mantiene el bloqueo (decideOrphan)
  }
}
