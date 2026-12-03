// Adaptadores de red (Stellar RPC, Horizon, TW GET) y política en BD para sponsorAndSubmit.
import type { ChainState, FundExpected, XdrExpected } from '@code-witness/core';
import { fromStroops, toStroops } from '@code-witness/core';
import { Networks, TransactionBuilder, rpc } from '@stellar/stellar-sdk';
import { toEscrowTerms } from './escrow-terms.ts';
import { SponsorError, type SponsorDeps, type SponsorRequest, type TxStatus } from './sponsor.ts';

const POLL_DELAY_MS = 1_500;
const POLL_MAX_ATTEMPTS = 20;
const RPC_TIMEOUT_MS = 15_000;
const AUTH_EXPIRY_SLACK_LEDGERS = 100;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface SqlPool { query<R>(sql: string, params?: unknown[]): Promise<{ rows: R[] }> }

export interface SponsorEnvConfig {
  pool: SqlPool;
  twBaseUrl: string;
  twApiKey: string;
  rpcUrl: string;
  horizonUrl: string;
  usdcSacId: string;
  sponsorKey: SponsorDeps['sponsorKey'];
}

async function fetchRawEscrow(baseUrl: string, apiKey: string, escrowId: string): Promise<unknown> {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const res = await fetch(`${cleanBase}/escrow/multi-release/v2/${encodeURIComponent(escrowId)}`, {
    headers: { 'x-api-key': apiKey },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new SponsorError('XDR_REJECTED', `TW GET respondió ${res.status}`);
  return res.json();
}

async function readActivePolicy(pool: SqlPool, escrowId: string): Promise<{ treasury: string; controlPubkey: string }> {
  const { rows } = await pool.query<{ treasury_account: string; control_pubkey: string }>(
    'SELECT treasury_account, control_pubkey FROM skill_policies WHERE escrow_id = $1 AND active = true LIMIT 1',
    [escrowId],
  );
  const row = rows[0];
  if (!row) throw new SponsorError('POLICY_NOT_FOUND', 'no hay política activa registrada para este escrow');
  return { treasury: row.treasury_account, controlPubkey: row.control_pubkey };
}

function sumEscrowAmount(expected: ReturnType<typeof toEscrowTerms>): string {
  return fromStroops(expected.milestones.reduce((acc, m) => acc + toStroops(m.amount), 0n));
}

async function loadExpected(cfg: SponsorEnvConfig, server: rpc.Server, req: SponsorRequest): Promise<XdrExpected> {
  const [policy, rawEscrow, latest] = await Promise.all([
    readActivePolicy(cfg.pool, req.escrowId),
    fetchRawEscrow(cfg.twBaseUrl, cfg.twApiKey, req.escrowId),
    server.getLatestLedger(),
  ]);
  const escrow = toEscrowTerms(rawEscrow, req.escrowId);
  const base = {
    contractId: req.escrowId, treasury: policy.treasury, controlPubkey: policy.controlPubkey,
    usdcSac: cfg.usdcSacId, escrow, rpcUrl: cfg.rpcUrl, horizonUrl: cfg.horizonUrl,
    maxAuthExpirationLedger: latest.sequence + AUTH_EXPIRY_SLACK_LEDGERS,
  };
  if (req.action === 'fund') return { ...base, action: 'fund', amount: sumEscrowAmount(escrow) } satisfies FundExpected;
  if (req.milestoneIndex === undefined) throw new SponsorError('INVALID_REQUEST', 'falta milestoneIndex para approve');
  return { ...base, action: 'approve', milestoneIndex: req.milestoneIndex };
}

async function readChain(expected: XdrExpected): Promise<ChainState> {
  const cleanHorizon = expected.horizonUrl.replace(/\/+$/, '');
  const res = await fetch(`${cleanHorizon}/accounts/${encodeURIComponent(expected.treasury)}`, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new SponsorError('XDR_REJECTED', `Horizon respondió ${res.status}`);
  const body = (await res.json()) as { sequence?: unknown };
  if (typeof body.sequence !== 'string' || !/^\d+$/.test(body.sequence)) throw new SponsorError('XDR_REJECTED', 'secuencia inválida');
  return { accountSequence: BigInt(body.sequence), nowSeconds: Math.floor(Date.now() / 1000) };
}

async function pollRpc(server: rpc.Server, innerHash: string): Promise<TxStatus> {
  for (let i = 0; i < POLL_MAX_ATTEMPTS; i++) {
    const res = await server.getTransaction(innerHash);
    if (res.status === rpc.Api.GetTransactionStatus.SUCCESS) return 'SUCCESS';
    if (res.status === rpc.Api.GetTransactionStatus.FAILED) return 'FAILED';
    await sleep(POLL_DELAY_MS);
  }
  return 'UNKNOWN';
}

export function createSponsorDeps(cfg: SponsorEnvConfig): SponsorDeps {
  const server = new rpc.Server(cfg.rpcUrl);
  server.httpClient.defaults.timeout = RPC_TIMEOUT_MS;
  return {
    sponsorKey: cfg.sponsorKey,
    loadExpected: (req) => loadExpected(cfg, server, req),
    readChain,
    sendToRpc: async (feeBumpXdr) => server.sendTransaction(TransactionBuilder.fromXDR(feeBumpXdr, Networks.TESTNET)),
    pollTransaction: (innerHash) => pollRpc(server, innerHash),
  };
}
