// Lecturas de Horizon para G4 (CLAUDE.md §7): la tx de cada lote y las últimas 200 tx exitosas con
// source_account == ANCHOR_PUBKEY (Horizon incluye tx de terceros: se filtran; máximo 5 páginas de 200).
export const HISTORY_SIZE = 200;
const PAGE_LIMIT = 200;
const MAX_PAGES = 5;

export interface AnchorTxView { successful: boolean; source: string; memoHashHex: string | null }
export interface AnchorHistory { complete: boolean; txs: { txHash: string; memoHashHex: string | null }[] }

interface HorizonTx { hash?: unknown; successful?: unknown; source_account?: unknown; memo_type?: unknown; memo?: unknown }

const memoHex = (tx: HorizonTx): string | null =>
  (tx.memo_type === 'hash' && typeof tx.memo === 'string' ? Buffer.from(tx.memo, 'base64').toString('hex') : null);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

async function getJson(fetcher: typeof fetch, url: string, timeoutMs: number): Promise<unknown> {
  const response = await fetcher(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Horizon respondió ${response.status}`);
  return response.json();
}

function pageOf(body: unknown): { records: HorizonTx[]; next: string | null } {
  if (!isRecord(body) || !isRecord(body._embedded) || !Array.isArray(body._embedded.records)) throw new Error('página de Horizon mal formada');
  const links = isRecord(body._links) && isRecord(body._links.next) ? body._links.next.href : null;
  return { records: body._embedded.records.filter(isRecord), next: typeof links === 'string' ? links : null };
}

export interface HorizonAnchorReader { anchorTx(txHash: string): Promise<AnchorTxView | null>; recentAnchors(): Promise<AnchorHistory> }

export function createHorizonAnchorReader(config: { horizonUrl: string; anchorPubkey: string; fetch?: typeof fetch; timeoutMs?: number }): HorizonAnchorReader {
  const fetcher = config.fetch ?? fetch;
  const timeoutMs = config.timeoutMs ?? 15_000;
  return {
    anchorTx: async (txHash) => {
      const body = await getJson(fetcher, `${config.horizonUrl}/transactions/${encodeURIComponent(txHash)}`, timeoutMs);
      if (body === null) return null;
      if (!isRecord(body) || typeof body.successful !== 'boolean' || typeof body.source_account !== 'string') throw new Error('tx de Horizon mal formada');
      return { successful: body.successful, source: body.source_account, memoHashHex: memoHex(body) };
    },
    recentAnchors: async () => {
      const txs: AnchorHistory['txs'] = [];
      let url: string | null = `${config.horizonUrl}/accounts/${config.anchorPubkey}/transactions?order=desc&limit=${PAGE_LIMIT}`;
      for (let page = 0; page < MAX_PAGES && url !== null && txs.length < HISTORY_SIZE; page += 1) {
        const { records, next } = pageOf(await getJson(fetcher, url, timeoutMs));
        records.filter((tx) => tx.successful === true && tx.source_account === config.anchorPubkey)
          .forEach((tx) => txs.push({ txHash: String(tx.hash), memoHashHex: memoHex(tx) }));
        url = records.length < PAGE_LIMIT ? null : next;
      }
      return { complete: txs.length >= HISTORY_SIZE || url === null, txs: txs.slice(0, HISTORY_SIZE) };
    },
  };
}
