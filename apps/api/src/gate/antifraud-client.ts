// Cliente de apps/antifraud (AntifraudContract). La respuesta se valida con esquema estricto (fail-closed).
import type { AntifraudContract } from '@code-witness/contracts';
import { withTimeout, type MilestoneRef } from '@code-witness/core';

type Verify = AntifraudContract['POST /verify-invoice'];
const TIMEOUT_MS = 15_000;

function parseResponse(body: unknown): Verify['out'] {
  if (typeof body !== 'object' || body === null) throw new Error('respuesta de antifraude mal formada');
  const { receiptId, result, reasons } = body as Record<string, unknown>;
  const valid = Number.isSafeInteger(receiptId) && (result === 'approved' || result === 'rejected')
    && Array.isArray(reasons) && reasons.every((reason) => typeof reason === 'string');
  if (!valid || Object.keys(body).length !== 3) throw new Error('respuesta de antifraude mal formada');
  return { receiptId: Number(receiptId), result, reasons: reasons as string[] };
}

export type VerifyInvoice = (ref: MilestoneRef, skillPolicyHash: string, invoiceRaw: string) => Promise<Verify['out']>;

export function createAntifraudClient(baseUrl: string, send: typeof fetch = fetch): VerifyInvoice {
  return async (ref, skillPolicyHash, invoiceRaw) => {
    const request: Verify['in'] = { ...ref, skillPolicyHash, invoiceRaw };
    const response = await withTimeout(send(`${baseUrl}/verify-invoice`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request),
    }), TIMEOUT_MS, 'antifraude');
    if (!response.ok) throw new Error(`antifraude respondió ${response.status}`);
    return parseResponse(await response.json());
  };
}
