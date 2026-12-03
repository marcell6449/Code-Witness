// Ensambla el patrocinio real (CLAUDE.md §8): política activa de la BD, escrow y envío por Stellar RPC,
// SPONSOR_SECRET_KEY solo para el sobre fee-bump. También conecta la aprobación humana (A15) a este patrocinio.
import { activePolicy } from '@code-witness/db';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import type pg from 'pg';
import type { SubmitApproval } from '../witness/a15-wiring.ts';
import { createRpcSponsorChain, rpcServer } from './rpc-chain.ts';
import { toApiError } from './routes.ts';
import { sponsorAndSubmit, type SponsorDeps } from './sponsor.ts';

const CONFIRM_TIMEOUT_MS = 30_000;
const POLL_MS = 1_000;

export interface SponsorConfig { sponsor: Keypair; usdcSac: string; rpcUrl: string; horizonUrl: string }

type Env = Record<string, string | undefined>;

function required(env: Env, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Variable ${name}: falta o está vacía (ver apps/api/.env.example)`);
  return value;
}

export function loadSponsorConfig(env: Env): SponsorConfig {
  const usdcSac = required(env, 'USDC_SAC_ID');
  if (!StrKey.isValidContract(usdcSac)) throw new Error('Variable USDC_SAC_ID: no es un contrato C… válido');
  return {
    sponsor: Keypair.fromSecret(required(env, 'SPONSOR_SECRET_KEY')), usdcSac,
    rpcUrl: required(env, 'STELLAR_RPC_URL'), horizonUrl: required(env, 'STELLAR_HORIZON_URL'),
  };
}

export function createSponsorDeps(pool: pg.Pool, config: SponsorConfig): SponsorDeps {
  const chain = createRpcSponsorChain({
    server: rpcServer(config.rpcUrl), readSource: config.sponsor.publicKey(), confirmTimeoutMs: CONFIRM_TIMEOUT_MS, pollMs: POLL_MS,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)), nowMs: () => Date.now(),
  });
  return {
    activePolicy: (escrowId) => activePolicy(pool, escrowId), chain, sponsor: config.sponsor, usdcSac: config.usdcSac,
    rpcUrl: config.rpcUrl, horizonUrl: config.horizonUrl, nowSeconds: () => Math.floor(Date.now() / 1000),
  };
}

/** approve-milestones de la aprobación humana: mismo patrocinio (V1-V6, fee-bump, RPC) para el hito revisado. */
export function sponsoredApproval(deps: SponsorDeps): SubmitApproval {
  return async (signedXdr, ref) => {
    try {
      return await sponsorAndSubmit({ action: 'approve', escrowId: ref.escrowId, milestoneIndex: ref.milestoneIndex, signedXdr }, deps);
    } catch (error) {
      throw toApiError(error);
    }
  };
}
