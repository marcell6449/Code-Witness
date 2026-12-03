// Despliega el escrow de Code Witness con la tesorería Cavos en roles.approvers (CLAUDE.md §5).
// Uso: pnpm exec tsx scripts/deploy-escrow.ts [--treasury G...] [--write-env]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createTwOps } from '@code-witness/tw';
import { Keypair } from '@stellar/stellar-sdk';
import { buildDeployPlan, deployTotal, parseDemoScale } from './lib/deploy-plan.ts';
import { fillEnv } from './lib/env-file.ts';
import { createLogger, type Logger } from './lib/log.ts';
import { signChecked } from './lib/sign-guard.ts';

const EXPLORER = 'https://stellar.expert/explorer/testnet';
const root = new URL('../', import.meta.url);
const envFile = new URL('./.env', import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(envFile);

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`falta ${name} en scripts/.env`);
  return value;
}

function cliArgs(): { treasury: string; writeEnv: boolean } {
  const { values } = parseArgs({ options: { treasury: { type: 'string' }, 'write-env': { type: 'boolean', default: false } } });
  return { treasury: values.treasury?.trim() || required('TREASURY_CAVOS_PUBKEY'), writeEnv: Boolean(values['write-env']) };
}

function updateEscrowEnv(contractId: string, treasury: string, log: Logger): void {
  const targets: Array<[string, Record<string, string>]> = [
    ['apps/api/.env', { ESCROW_CONTRACT_ID: contractId }],
    ['apps/web/.env.local', { NEXT_PUBLIC_ESCROW_CONTRACT_ID: contractId }],
    ['scripts/.env', { TREASURY_CAVOS_PUBKEY: treasury, ESCROW_CONTRACT_ID: contractId }],
  ];
  for (const [rel, entries] of targets) {
    const file = fileURLToPath(new URL(rel, root));
    if (!existsSync(file)) continue;
    writeFileSync(file, fillEnv(readFileSync(file, 'utf8'), new Map(Object.entries(entries)), true));
    log('info', 'ENV_UPDATED', { file: rel });
  }
}

async function main(): Promise<void> {
  const log = createLogger('deploy-escrow');
  const scale = parseDemoScale(process.env['DEMO_SCALE']);
  const { treasury, writeEnv } = cliArgs();
  const admin = Keypair.fromSecret(required('ADMIN_SECRET_KEY'));
  const accounts = {
    admin: admin.publicKey(), agent: required('AGENT_PUBKEY'), treasury,
    platform: required('PLATFORM_PUBKEY'), supplier: required('SUPPLIER_PUBKEY'), auditor: required('AUDITOR_PUBKEY'),
  };
  const ops = createTwOps({ baseUrl: required('TW_BASE_URL'), apiKey: required('TW_API_KEY') });
  const built = await ops.buildDeploy(buildDeployPlan(accounts, required('USDC_ISSUER'), `cw-${scale}-${Date.now()}`, scale));
  const outcome = await ops.submitDeploy(signChecked(built.unsignedXdr, admin, null));
  const contractId = outcome.contractId || built.contractId;
  log(outcome.status === 'SUCCESS' ? 'info' : 'error', 'DEPLOY_RESULT', {
    status: outcome.status, scale, totalUsdc: deployTotal(scale), contractId,
    contractUrl: `${EXPLORER}/contract/${contractId}`, txUrl: `${EXPLORER}/tx/${outcome.hash}`,
  });
  if (outcome.status !== 'SUCCESS' || contractId !== built.contractId || !/^C[A-Z2-7]{55}$/.test(contractId)) {
    throw new Error(`deploy en estado ${outcome.status} o contractId inesperado; revisar ${outcome.hash}`);
  }
  if (writeEnv) updateEscrowEnv(contractId, treasury, log);
}

main().catch((error: unknown) => {
  createLogger('deploy-escrow')('error', 'DEPLOY_FAILED', { message: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
});
