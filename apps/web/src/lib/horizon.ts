// Lectura de la cuenta de tesorería en Horizon: tras create(), revisar signers y thresholds (CLAUDE.md §6).
import { STELLAR_ACCOUNT, type Asset } from './config.ts';

const NOT_FOUND = 404;
const TX_HASH = /^[0-9a-f]{64}$/;
const EXPLORER = 'https://stellar.expert/explorer/testnet';

export interface Signer { key: string; weight: number; }
export interface Thresholds { low: number; med: number; high: number; }
export type AccountSummary =
  | { exists: false }
  | { exists: true; xlm: string; usdc: string | null; numSponsored: number; signers: Signer[]; thresholds: Thresholds };
export interface HorizonDeps { fetch: typeof fetch; horizonUrl: string; }

export class HorizonError extends Error {
  constructor(why: string) {
    super(`Horizon: ${why}`);
    this.name = 'HorizonError';
  }
}

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function integer(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw new HorizonError(`${field} no es entero`);
  return value;
}

function text(value: unknown, field: string): string {
  if (typeof value !== 'string') throw new HorizonError(`${field} no es texto`);
  return value;
}

function readBalance(balances: Json[], match: (b: Json) => boolean, field: string): string | null {
  const line = balances.find(match);
  return line ? text(line.balance, field) : null;
}

function readSigners(value: unknown): Signer[] {
  if (!Array.isArray(value)) throw new HorizonError('signers no es lista');
  return value.map((s: unknown) => {
    if (!isObject(s)) throw new HorizonError('signer mal formado');
    return { key: text(s.key, 'signer.key'), weight: integer(s.weight, 'signer.weight') };
  });
}

function readThresholds(value: unknown): Thresholds {
  if (!isObject(value)) throw new HorizonError('thresholds mal formado');
  return { low: integer(value.low_threshold, 'low'), med: integer(value.med_threshold, 'med'), high: integer(value.high_threshold, 'high') };
}

function readAccount(body: unknown, address: string, usdc: Asset): AccountSummary {
  if (!isObject(body) || body.account_id !== address) throw new HorizonError('la respuesta no es de la cuenta pedida');
  if (!Array.isArray(body.balances) || !body.balances.every(isObject)) throw new HorizonError('balances mal formado');
  const balances = body.balances;
  const xlm = readBalance(balances, (b) => b.asset_type === 'native', 'xlm');
  if (xlm === null) throw new HorizonError('falta el saldo nativo');
  const usdcBalance = readBalance(balances, (b) => b.asset_code === usdc.code && b.asset_issuer === usdc.issuer, 'usdc');
  return {
    exists: true, xlm, usdc: usdcBalance, numSponsored: integer(body.num_sponsored ?? 0, 'num_sponsored'),
    signers: readSigners(body.signers), thresholds: readThresholds(body.thresholds),
  };
}

export async function fetchAccountSummary(deps: HorizonDeps, address: string, usdc: Asset): Promise<AccountSummary> {
  if (!STELLAR_ACCOUNT.test(address)) throw new HorizonError('dirección inválida');
  const response = await deps.fetch(`${deps.horizonUrl}/accounts/${address}`);
  if (response.status === NOT_FOUND) return { exists: false };
  if (!response.ok) throw new HorizonError(`estado ${response.status}`);
  return readAccount(await response.json(), address, usdc);
}

/** Enlace a una transacción de testnet; null si el valor no es un hash (no se enlaza nada dudoso). */
export const txUrl = (hash: string | null | undefined): string | null => (TX_HASH.test(hash ?? '') ? `${EXPLORER}/tx/${hash}` : null);

export function stellarExpertUrl(kind: 'account' | 'tx', id: string): string {
  const valid = kind === 'account' ? STELLAR_ACCOUNT.test(id) : TX_HASH.test(id);
  if (!valid) throw new HorizonError(`${kind} inválido para el explorador`);
  return `${EXPLORER}/${kind}/${id}`;
}
