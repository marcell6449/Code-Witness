// Despliega el escrow multi-release de la demo (CLAUDE.md §5). Solo firma ADMIN; las demás cuentas se leen
// como claves públicas. DEMO_SCALE=rehearsal: 0.3/0.3/0.4 con TEST_TREASURY; final: 3/3/4 con la cuenta Cavos.
// No fondea: el fondeo lo firma la tesorería (Cavos en el navegador). Uso: pnpm deploy:escrow
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createTwOps } from '@code-witness/tw';
import { Keypair } from '@stellar/stellar-sdk';
import { DeployConfigError, deployAccounts } from './lib/deploy-accounts.ts';
import { deployEscrow, EXPLORER } from './lib/deploy.ts';
import { createLogger, type Logger } from './lib/log.ts';
import { escrowDeploy, parseScale, scaleTotal } from './lib/rehearsal-plan.ts';

const readEnv = (name: string): string | undefined => process.env[name] || undefined;

function required(name: string): string {
  const value = readEnv(name);
  if (!value) throw new DeployConfigError('MISSING_ENV', `falta ${name} en scripts/.env`);
  return value;
}

async function main(log: Logger): Promise<void> {
  const scale = parseScale(readEnv('DEMO_SCALE'));
  const admin = Keypair.fromSecret(required('ADMIN_SECRET_KEY'));
  const accounts = deployAccounts(scale, readEnv, admin.publicKey());
  const ops = createTwOps({ baseUrl: required('TW_BASE_URL'), apiKey: required('TW_API_KEY') });
  const request = escrowDeploy(scale, accounts, required('USDC_ISSUER'), `${scale}-${Date.now()}`);
  const { contractId } = await deployEscrow(ops, request, admin, log);
  log('info', 'ESCROW_DEPLOYED', {
    scale, contractId, treasury: accounts.treasury, fundAmount: scaleTotal(scale), contract: `${EXPLORER}/contract/${contractId}`,
  });
}

const envFile = new URL('./.env', import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(fileURLToPath(envFile));
const log = createLogger('deploy-escrow');
try {
  await main(log);
} catch (error) {
  const code = error instanceof Error && 'code' in error ? String(error.code) : 'DEPLOY_FAILED';
  log('error', code, { message: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
}
