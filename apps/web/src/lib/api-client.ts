// Llamadas HTTP desde apps/web hacia apps/api para construir y patrocinar transacciones de escrow.
export interface SubmittedTx { hash: string; status: 'SUCCESS' | 'FAILED' | 'UNKNOWN' }

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const err = typeof payload === 'object' && payload !== null && 'error' in payload ? (payload as { error?: { code?: string; message?: string } }).error : undefined;
    throw new Error(err ? `${err.code ?? 'API'}: ${err.message ?? response.status}` : `HTTP ${response.status}`);
  }
  return payload as T;
}

export const buildFundTx = (apiUrl: string, input: { escrowId: string; signer: string; amount: string }) =>
  postJson<{ unsignedXdr: string }>(`${apiUrl}/api/escrows/fund/build`, input);

export const sponsorAndSubmitTx = (apiUrl: string, input: { action: 'fund' | 'approve'; escrowId: string; milestoneIndex?: number; signedXdr: string }) =>
  postJson<SubmittedTx>(`${apiUrl}/api/tx/sponsor-and-submit`, input);
