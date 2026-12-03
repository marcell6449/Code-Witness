// Lecturas y envío del patrocinio por Stellar RPC (CLAUDE.md §8). REVISIÓN HUMANA: pagos.
// El sobre fee-bump se envía UNA vez por RPC (nunca por /stellar/send-transaction de TW, que lo rechaza);
// la confirmación consulta el hash del sobre y exige que la tx incluida tenga el innerHash esperado.
// Cualquier duda (error de red, NOT_FOUND al vencer el plazo, hash interno distinto) → UNKNOWN, sin reintento.
import { Account, Contract, FeeBumpTransaction, Networks, Transaction, TransactionBuilder, rpc, type xdr } from '@stellar/stellar-sdk';
import { SponsorError } from './errors.ts';
import type { SponsorChain, Submitted } from './sponsor.ts';

/** Subconjunto de rpc.Server que usa el patrocinio (inyectable en pruebas). */
export interface RpcPort {
  getAccount(address: string): Promise<{ sequenceNumber(): string }>;
  getLatestLedger(): Promise<{ sequence: number }>;
  simulateTransaction(tx: Transaction): Promise<rpc.Api.SimulateTransactionResponse>;
  sendTransaction(tx: FeeBumpTransaction): Promise<{ status: rpc.Api.SendTransactionStatus }>;
  getTransaction(hash: string): Promise<rpc.Api.GetTransactionResponse>;
}

export interface RpcChainDeps {
  server: RpcPort;
  /** Cuenta existente usada como origen de la simulación de lectura (no firma nada). */
  readSource: string;
  confirmTimeoutMs: number; pollMs: number;
  sleep(ms: number): Promise<void>; nowMs(): number;
}

const READ_FUNCTION = 'get_escrow';
const READ_FEE = '100';
const READ_TIMEOUT_SECONDS = 30;
const NOT_SENT: ReadonlySet<rpc.Api.SendTransactionStatus> = new Set(['ERROR', 'TRY_AGAIN_LATER']);

async function readEscrow(deps: RpcChainDeps, contractId: string): Promise<xdr.ScVal> {
  const tx = new TransactionBuilder(new Account(deps.readSource, '0'), { fee: READ_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(contractId).call(READ_FUNCTION)).setTimeout(READ_TIMEOUT_SECONDS).build();
  const result = await deps.server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(result) || result.result === undefined) {
    throw new SponsorError('ESCROW_UNREADABLE', `get_escrow no se pudo simular: ${rpc.Api.isSimulationError(result) ? result.error : 'sin resultado'}`);
  }
  return result.result.retval;
}

/** Hash de la tx interna de un sobre fee-bump incluido; null si no es fee-bump. */
function includedInnerHash(envelope: xdr.TransactionEnvelope): string | null {
  const tx = TransactionBuilder.fromXDR(envelope, Networks.TESTNET);
  return tx instanceof FeeBumpTransaction ? tx.innerTransaction.hash().toString('hex') : null;
}

async function lookup(deps: RpcChainDeps, outerHash: string, innerHash: string): Promise<Submitted['status'] | null> {
  try {
    const found = await deps.server.getTransaction(outerHash);
    if (found.status === rpc.Api.GetTransactionStatus.NOT_FOUND) return null;
    if (includedInnerHash(found.envelopeXdr) !== innerHash) return 'UNKNOWN';
    return found.status === rpc.Api.GetTransactionStatus.SUCCESS ? 'SUCCESS' : 'FAILED';
  } catch {
    return null;
  }
}

async function confirm(deps: RpcChainDeps, outerHash: string, innerHash: string): Promise<Submitted['status']> {
  const deadline = deps.nowMs() + deps.confirmTimeoutMs;
  for (;;) {
    const status = await lookup(deps, outerHash, innerHash);
    if (status !== null) return status;
    if (deps.nowMs() >= deadline) return 'UNKNOWN';
    await deps.sleep(deps.pollMs);
  }
}

async function submit(deps: RpcChainDeps, envelope: string, innerHash: string): Promise<Submitted> {
  const feeBump = TransactionBuilder.fromXDR(envelope, Networks.TESTNET);
  if (!(feeBump instanceof FeeBumpTransaction)) throw new SponsorError('XDR_REJECTED', 'solo se envían sobres fee-bump');
  const outerHash = feeBump.hash().toString('hex');
  let sent: { status: rpc.Api.SendTransactionStatus };
  try {
    sent = await deps.server.sendTransaction(feeBump);
  } catch {
    return { hash: innerHash, status: 'UNKNOWN' };
  }
  if (NOT_SENT.has(sent.status)) return { hash: innerHash, status: 'FAILED' };
  return { hash: innerHash, status: await confirm(deps, outerHash, innerHash) };
}

/** Una lectura que falla antes de enviar nada es RPC_UNAVAILABLE (nada se patrocina). */
async function reading<T>(what: string, task: () => Promise<T>): Promise<T> {
  try {
    return await task();
  } catch (error) {
    if (error instanceof SponsorError) throw error;
    throw new SponsorError('RPC_UNAVAILABLE', `no se pudo leer ${what}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export function createRpcSponsorChain(deps: RpcChainDeps): SponsorChain {
  return {
    readEscrow: (contractId) => reading('el escrow', () => readEscrow(deps, contractId)),
    accountSequence: (account) => reading('la secuencia', async () => BigInt((await deps.server.getAccount(account)).sequenceNumber())),
    latestLedger: () => reading('el último ledger', async () => (await deps.server.getLatestLedger()).sequence),
    submit: (envelope, innerHash) => submit(deps, envelope, innerHash),
  };
}

/** Puerto real: rpc.Server del SDK. */
export function rpcServer(rpcUrl: string): RpcPort {
  return new rpc.Server(rpcUrl, { allowHttp: rpcUrl.startsWith('http://') });
}
