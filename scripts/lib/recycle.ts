// Reciclaje de USDC de testnet (faucet: 20 USDC cada 2 h): devuelve el USDC de las cuentas de demo a la
// tesorería de ensayo (u otra G… indicada) para repetir ensayos. Conservador: por defecto solo informa;
// con --apply envía un pago por origen, sin reintentos. Nunca deja un origen bajo su reserva mínima de XLM
// y exige trustline de USDC autorizada y con espacio en el destino.
import { parseArgs } from 'node:util';
import { formatUsdc, fromStroops, toStroops } from '@code-witness/core';
import { Account, Asset, BASE_FEE, type Keypair, Networks, Operation, StrKey, TransactionBuilder } from '@stellar/stellar-sdk';
import type { Logger } from './log.ts';

/** Reserva base de Stellar: (2 + subentradas + patrocinadas − patrocinadoras) × 0,5 XLM. */
const BASE_RESERVE_STROOPS = 5_000_000n;
const TX_TIMEOUT_SECONDS = 60;

export interface Balance {
  asset_type: string; balance: string; asset_code?: string; asset_issuer?: string; limit?: string;
  selling_liabilities?: string; buying_liabilities?: string; is_authorized?: boolean;
}
/** Campos de GET /accounts/{id} de Horizon que se usan. */
export interface AccountView { id: string; sequence: string; subentry_count: number; num_sponsoring: number; num_sponsored: number; balances: Balance[] }

export interface RecycleDeps {
  loadAccount(id: string): Promise<AccountView>;
  submit(envelopeXdr: string): Promise<{ hash: string }>;
  usdcIssuer: string;
  log: Logger;
}

export interface RecycleArgs { apply: boolean; to: string | null; keep: string }
export type SkipReason = 'NOTHING_TO_SEND' | 'XLM_RESERVE' | 'NO_TRUSTLINE';
export interface PlannedTransfer { from: string; amount: string; skip: SkipReason | null }
export interface TransferResult extends PlannedTransfer { hash: string | null; error: string | null }

type RecycleCode = 'BAD_ARGS' | 'SAME_ACCOUNT' | 'DESTINATION_NO_TRUSTLINE' | 'DESTINATION_LIMIT';
export class RecycleError extends Error {
  constructor(readonly code: RecycleCode, detail: string) { super(`${code}: ${detail}`); this.name = 'RecycleError'; }
}

function usdcAmount(raw: string): string {
  try {
    return formatUsdc(raw);
  } catch {
    throw new RecycleError('BAD_ARGS', `monto inválido: ${raw}`);
  }
}

export function parseRecycleArgs(args: string[]): RecycleArgs {
  const { values } = parseArgs({ args, options: { apply: { type: 'boolean' }, to: { type: 'string' }, keep: { type: 'string' } } });
  if (values.to !== undefined && !StrKey.isValidEd25519PublicKey(values.to)) throw new RecycleError('BAD_ARGS', '--to debe ser una cuenta G… válida');
  return { apply: values.apply === true, to: values.to ?? null, keep: usdcAmount(values.keep ?? '0') };
}

const stroops = (value: string | undefined): bigint => toStroops(formatUsdc(value ?? '0'));

function usdcLine(account: AccountView, issuer: string): Balance | null {
  return account.balances.find((b) => b.asset_code === 'USDC' && b.asset_issuer === issuer) ?? null;
}

function spendableXlm(account: AccountView): bigint {
  const native = account.balances.find((b) => b.asset_type === 'native');
  const reserve = BigInt(2 + account.subentry_count + account.num_sponsoring - account.num_sponsored) * BASE_RESERVE_STROOPS;
  return stroops(native?.balance) - stroops(native?.selling_liabilities) - reserve;
}

async function checkDestination(to: string, total: bigint, deps: RecycleDeps): Promise<void> {
  const line = usdcLine(await deps.loadAccount(to), deps.usdcIssuer);
  if (line === null || line.is_authorized !== true) throw new RecycleError('DESTINATION_NO_TRUSTLINE', `${to} no tiene trustline de USDC autorizada`);
  const room = stroops(line.limit) - stroops(line.balance) - stroops(line.buying_liabilities);
  if (room < total) throw new RecycleError('DESTINATION_LIMIT', `${to} solo admite ${fromStroops(room)} USDC más`);
}

async function planOne(from: string, keep: bigint, deps: RecycleDeps): Promise<PlannedTransfer> {
  const account = await deps.loadAccount(from);
  const line = usdcLine(account, deps.usdcIssuer);
  if (line === null) return { from, amount: '0.0000000', skip: 'NO_TRUSTLINE' };
  const amount = stroops(line.balance) - stroops(line.selling_liabilities) - keep;
  if (amount <= 0n) return { from, amount: '0.0000000', skip: 'NOTHING_TO_SEND' };
  const skip = spendableXlm(account) < BigInt(BASE_FEE) ? 'XLM_RESERVE' : null;
  return { from, amount: fromStroops(amount), skip };
}

export async function planRecycle(sources: string[], to: string, keep: string, deps: RecycleDeps): Promise<PlannedTransfer[]> {
  if (sources.includes(to)) throw new RecycleError('SAME_ACCOUNT', 'el destino no puede ser uno de los orígenes');
  const plan: PlannedTransfer[] = [];
  for (const from of sources) plan.push(await planOne(from, toStroops(usdcAmount(keep)), deps));
  const total = plan.filter((p) => p.skip === null).reduce((sum, p) => sum + toStroops(p.amount), 0n);
  await checkDestination(to, total, deps);
  return plan;
}

async function pay(item: PlannedTransfer, signer: Keypair, to: string, deps: RecycleDeps): Promise<TransferResult> {
  const account = await deps.loadAccount(item.from);
  const tx = new TransactionBuilder(new Account(item.from, account.sequence), { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.payment({ destination: to, asset: new Asset('USDC', deps.usdcIssuer), amount: item.amount }))
    .setTimeout(TX_TIMEOUT_SECONDS).build();
  tx.sign(signer);
  const hash = tx.hash().toString('hex');
  try {
    await deps.submit(tx.toXDR());
    return { ...item, hash, error: null };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { ...item, hash: null, error: `${reason}; consultar la tx ${hash} antes de repetir` };
  }
}

export async function recycleUsdc(options: { apply: boolean; to: string; keep: string }, signers: Keypair[], deps: RecycleDeps): Promise<TransferResult[]> {
  const plan = await planRecycle(signers.map((s) => s.publicKey()), options.to, options.keep, deps);
  const results: TransferResult[] = [];
  for (const [index, item] of plan.entries()) {
    const signer = signers[index];
    const result = !options.apply || item.skip !== null || signer === undefined ? { ...item, hash: null, error: null } : await pay(item, signer, options.to, deps);
    deps.log(result.error === null ? 'info' : 'error', options.apply ? 'RECYCLE_SENT' : 'RECYCLE_PLAN',
      { from: item.from, to: options.to, amount: item.amount, skip: item.skip ?? '', hash: result.hash ?? '', error: result.error ?? '' });
    results.push(result);
  }
  return results;
}
