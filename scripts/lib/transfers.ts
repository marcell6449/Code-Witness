// Montos realmente movidos por una transacción, según Horizon (incluye la comisión de protocolo).
interface BalanceChange { from?: string; to?: string; amount?: string; asset_code?: string }
interface Operations { _embedded?: { records?: { asset_balance_changes?: BalanceChange[] }[] } }

const TIMEOUT_MS = 20_000;

export async function netTransfers(horizonUrl: string, hash: string, send: typeof fetch = fetch): Promise<string[]> {
  const response = await send(`${horizonUrl}/transactions/${hash}/operations`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) return [`Horizon no devolvió los movimientos (HTTP ${response.status}); revisarlos en stellar.expert.`];
  const body = (await response.json()) as Operations;
  const changes = body._embedded?.records?.flatMap((record) => record.asset_balance_changes ?? []) ?? [];
  if (changes.length === 0) return ['Horizon no reporta movimientos para esta transacción.'];
  return changes.map(({ from, to, amount, asset_code: code }) => `${amount} ${code}: ${from} -> ${to}`);
}
