// Cliente de la Core API v2 de Trustless Work (CLAUDE.md §5).
import type { Distribution, Tw } from '@code-witness/contracts';
import { formatUsdc } from '@code-witness/core';
import { Networks, TransactionBuilder } from '@stellar/stellar-sdk';
import { escrowView, record, text, TwError } from './response.ts';

export const ROUTE = '/escrow/multi-release/v2';
export const SEND_ROUTE = '/stellar/send-transaction';
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_REASON_LENGTH = 500;
const SUBMITTED = 'STELLAR_TX_SUBMITTED';
/** Rechazos que garantizan que la transacción no llegó a la red. Todo lo demás es incierto. */
export const NEVER_SENT = new Set(['STELLAR_TX_FEE_BUMP_REJECTED']);

export interface TwConfig { baseUrl: string; apiKey: string; fetch?: typeof fetch; timeoutMs?: number }

export type Call = (path: string, body?: Record<string, unknown>) => Promise<unknown>;

async function problem(response: Response): Promise<TwError> {
  const body: unknown = await response.json().catch(() => null);
  const code = typeof body === 'object' && body !== null && 'code' in body ? String(body.code) : 'TW_HTTP_ERROR';
  return new TwError(code, `HTTP ${response.status}`);
}

export function caller(config: TwConfig): Call {
  const send = config.fetch ?? fetch;
  const baseUrl = config.baseUrl.replace(/\/+$/, '');
  return async (path, body) => {
    const response = await send(baseUrl + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'x-api-key': config.apiKey, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(config.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw await problem(response);
    return response.json();
  };
}

export async function build(call: Call, action: string, body: Record<string, unknown>): Promise<{ unsignedXdr: string }> {
  const response = record(await call(`${ROUTE}/${action}`, body), action);
  return { unsignedXdr: text(response['unsignedXdr'], 'unsignedXdr') };
}

const wireDistribution = ({ address, amount }: Distribution) => ({ address, amount: Number(formatUsdc(amount)) });

async function submit(call: Call, signedXdr: string): ReturnType<Tw['submit']> {
  const hash = Buffer.from(TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET).hash()).toString('hex');
  try {
    const response = record(await call(SEND_ROUTE, { signedXdr }), 'send');
    const confirmed = response['code'] === SUBMITTED && response['txHash'] === hash;
    return { hash, status: confirmed ? 'SUCCESS' : 'UNKNOWN' };
  } catch (error) {
    const rejected = error instanceof TwError && NEVER_SENT.has(error.code);
    return { hash, status: rejected ? 'FAILED' : 'UNKNOWN' };
  }
}

export function createTw(config: TwConfig): Tw {
  const call = caller(config);
  return {
    getEscrow: async (id) => {
      const safeId = encodeURIComponent(id);
      const [escrow, balances] = await Promise.all([call(`${ROUTE}/${safeId}`), call(`${ROUTE}/escrow-balances?addresses=${safeId}`)]);
      return escrowView(escrow, balances, id);
    },
    buildApproveAndRelease: (id, i, signer) => build(call, 'approve-and-release-milestones', { contractId: id, signer, milestoneIndexes: [i] }),
    buildDispute: async (id, i, signer, reason) => {
      if (reason.length > MAX_REASON_LENGTH) throw new TwError('TW_REASON_TOO_LONG', `máximo ${MAX_REASON_LENGTH} caracteres`);
      return build(call, 'dispute-milestones', { contractId: id, signer, milestoneIndexes: [i], reason });
    },
    buildResolveDispute: async (id, i, signer, distributions) => build(call, 'resolve-dispute', {
      contractId: id, disputeResolver: signer, milestoneIndexes: [i], distributions: distributions.map(wireDistribution),
    }),
    submit: (signedXdr) => submit(call, signedXdr),
  };
}
