// Revisión humana de una disputa con resultado incierto (lógica en lib/dispute-close.ts). Sin --apply solo informa.
// Uso: tsx scripts/resolve-uncertain-dispute.ts --escrow C... --milestone 1 --alert <alertId> [--apply]
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createPool, pendingDispute, settleDispute } from '@code-witness/db';
import { closeUncertainDispute, type CloseDeps, type CloseRequest } from './lib/dispute-close.ts';
import { horizonLookup, requiredEnv, rpcLookup } from './lib/reservation.ts';

const USAGE = 'uso: --escrow C... --milestone N --alert <alertId> [--apply]';

function readArgs(): CloseRequest {
  const { values } = parseArgs({
    options: { escrow: { type: 'string' }, milestone: { type: 'string' }, alert: { type: 'string' }, apply: { type: 'boolean', default: false } },
  });
  const milestoneIndex = Number(values.milestone);
  if (!values.escrow || !values.alert || !values.milestone || !Number.isInteger(milestoneIndex)) throw new Error(USAGE);
  return { ref: { escrowId: values.escrow, milestoneIndex }, alertId: values.alert, apply: values.apply === true };
}

function dependencies(pool: ReturnType<typeof createPool>): CloseDeps {
  const rpcUrl = requiredEnv('STELLAR_RPC_URL');
  const horizonUrl = requiredEnv('STELLAR_HORIZON_URL');
  return {
    findPending: (ref) => pendingDispute(pool, ref),
    lookupRpc: (txHash) => rpcLookup(rpcUrl, txHash),
    lookupHorizon: (txHash) => horizonLookup(horizonUrl, txHash),
    nowSeconds: () => Math.floor(Date.now() / 1000),
    settle: (actionId, record, status) => settleDispute(pool, actionId, record, status),
  };
}

async function main(): Promise<void> {
  const envFile = new URL('./.env', import.meta.url);
  if (existsSync(envFile)) process.loadEnvFile(fileURLToPath(envFile));
  const request = readArgs();
  const pool = createPool(requiredEnv('DATABASE_URL'));
  try {
    console.log((await closeUncertainDispute(request, dependencies(pool))).message);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
