// Lectura de signers en Horizon (CLAUDE.md §7 G0: `control_pubkey` es signer con `weight > 0`).
import { ApiError } from './errors.ts';

const NOT_FOUND = 404;
const DEFAULT_TIMEOUT_MS = 10_000;

export interface AccountSigner { key: string; weight: number; }
export interface HorizonConfig { horizonUrl: string; fetch: typeof fetch; timeoutMs?: number; }
export type LoadSigners = (account: string) => Promise<AccountSigner[]>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toSigner(value: unknown): AccountSigner {
  if (!isRecord(value) || typeof value['key'] !== 'string' || !Number.isSafeInteger(value['weight'])) {
    throw new ApiError('UPSTREAM_INVALID', 'Horizon devolvió un signer mal formado');
  }
  return { key: value['key'], weight: Number(value['weight']) };
}

function parseSigners(body: unknown): AccountSigner[] {
  if (!isRecord(body) || !Array.isArray(body['signers'])) throw new ApiError('UPSTREAM_INVALID', 'Horizon no devolvió signers');
  return body['signers'].map(toSigner);
}

async function request(config: HorizonConfig, account: string): Promise<Response> {
  const url = `${config.horizonUrl}/accounts/${encodeURIComponent(account)}`;
  try {
    return await config.fetch(url, { signal: AbortSignal.timeout(config.timeoutMs ?? DEFAULT_TIMEOUT_MS) });
  } catch (error) {
    throw new ApiError('UPSTREAM_UNAVAILABLE', `Horizon no respondió: ${error instanceof Error ? error.name : 'desconocido'}`);
  }
}

export function createSignerLoader(config: HorizonConfig): LoadSigners {
  return async (account) => {
    const response = await request(config, account);
    if (response.status === NOT_FOUND) throw new ApiError('ACCOUNT_NOT_FOUND', `${account} no existe en Horizon`);
    if (!response.ok) throw new ApiError('UPSTREAM_UNAVAILABLE', `Horizon respondió HTTP ${response.status}`);
    const body: unknown = await response.json().catch(() => null);
    return parseSigners(body);
  };
}
