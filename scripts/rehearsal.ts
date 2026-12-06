// R2 (PLAN_DE_EJECUCION.md, bloque 1 de B): ciclo completo de Trustless Work con montos de ensayo.
// deploy → fund → hitos completados → hito 1 liberado (1/1) → hito 2 disputado y resuelto →
// hito 3 aprobado 1/2 por la tesorería y liberado 2/2 por el agente. Corrió el 2 dic (run.json). Desde el 3 dic
// la llave del agente no vive en scripts (§5): rehearsalAgentSigner falla cerrado antes de tocar la red.
// Con --fixtures guarda cada unsignedXdr y los hashes en packages/core/test/fixtures/rehearsal/.
// Fail-closed: cualquier resultado no confirmado detiene el ensayo sin reintentar.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Tw } from '@code-witness/contracts';
import { createTw, createTwOps, TW_PROTOCOL_FEE_ACCOUNT, type TwOps } from '@code-witness/tw';
import { Asset, Horizon, Keypair } from '@stellar/stellar-sdk';
import { rehearsalAgentSigner } from './lib/agent-key.ts';
import { deployEscrow, EXPLORER } from './lib/deploy.ts';
import { createRecorder, noRecorder, type Recorder } from './lib/fixture-recorder.ts';
import { createLogger, type Logger } from './lib/log.ts';
import { DISPUTED_INDEX, disputeSplit, HIGH_VALUE_INDEX, REHEARSAL_AMOUNTS, rehearsalDeploy, rehearsalEvidence, rehearsalTotal, RELEASED_INDEX } from './lib/rehearsal-plan.ts';
import { resolveDispute } from './lib/resolve.ts';
import { signChecked } from './lib/sign-guard.ts';
import { ensureUsdc } from './lib/usdc.ts';

const MAX_XLM_FOR_USDC = '50';
const FIXTURES_FLAG = '--fixtures';
const FIXTURES_DIR = fileURLToPath(new URL('../packages/core/test/fixtures/rehearsal/', import.meta.url));

class RehearsalError extends Error {
  constructor(readonly code: 'WRONG_SCALE' | 'MISSING_ENV' | 'TX_NOT_CONFIRMED' | 'FINAL_STATE', detail: string) { super(detail); }
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new RehearsalError('MISSING_ENV', `falta ${name} en scripts/.env`);
  return value;
}

type Role = 'admin' | 'agent' | 'treasury' | 'supplier' | 'auditor';
interface Ctx { tw: Tw; ops: TwOps; log: Logger; keys: Record<Role, Keypair>; platform: string; recorder: Recorder }

function context(log: Logger, recorder: Recorder): Ctx {
  const agent = rehearsalAgentSigner(process.env);
  const config = { baseUrl: required('TW_BASE_URL'), apiKey: required('TW_API_KEY') };
  const pair = (name: string) => Keypair.fromSecret(required(name));
  return {
    tw: createTw(config), ops: createTwOps(config), log, platform: required('PLATFORM_PUBKEY'), recorder,
    keys: { admin: pair('ADMIN_SECRET_KEY'), agent, treasury: pair('TEST_TREASURY_SECRET_KEY'), supplier: pair('SUPPLIER_SECRET_KEY'), auditor: pair('AUDITOR_SECRET_KEY') },
  };
}

function report(ctx: Ctx, step: string, outcome: Awaited<ReturnType<Tw['submit']>>): void {
  ctx.recorder.tx(step, outcome.hash, outcome.status);
  ctx.log(outcome.status === 'SUCCESS' ? 'info' : 'error', 'STEP', { step, status: outcome.status, tx: `${EXPLORER}/tx/${outcome.hash}` });
  if (outcome.status !== 'SUCCESS') throw new RehearsalError('TX_NOT_CONFIRMED', `${step}: ${outcome.status}; consultar ${outcome.hash} antes de cualquier otra acción`);
}

async function send(ctx: Ctx, step: string, built: Promise<{ unsignedXdr: string }>, signer: Keypair, contractId: string): Promise<void> {
  const { unsignedXdr } = await built;
  ctx.recorder.xdr(step, unsignedXdr);
  report(ctx, step, await ctx.tw.submit(signChecked(unsignedXdr, signer, contractId)));
}

async function deploy(ctx: Ctx, engagementId: string): Promise<string> {
  const { keys } = ctx;
  const accounts = { admin: keys.admin.publicKey(), agent: keys.agent.publicKey(), treasury: keys.treasury.publicKey(), platform: ctx.platform, supplier: keys.supplier.publicKey(), auditor: keys.auditor.publicKey() };
  const { contractId, hash } = await deployEscrow(ctx.ops, rehearsalDeploy(accounts, required('USDC_ISSUER'), engagementId), keys.admin, ctx.log, ctx.recorder.xdr);
  ctx.recorder.tx('deploy', hash, 'SUCCESS');
  ctx.recorder.contract(contractId);
  return contractId;
}

async function markCompleted(ctx: Ctx, contractId: string, engagementId: string): Promise<void> {
  const updates = REHEARSAL_AMOUNTS.map((_, index) => ({ index, newStatus: 'completed', newEvidence: rehearsalEvidence(engagementId, index) }));
  await send(ctx, 'change-milestone-status', ctx.ops.buildChangeStatus(contractId, ctx.keys.supplier.publicKey(), updates), ctx.keys.supplier, contractId);
}

async function disputeAndResolve(ctx: Ctx, contractId: string): Promise<void> {
  const { treasury, auditor, supplier } = ctx.keys;
  await send(ctx, 'dispute-milestones', ctx.tw.buildDispute(contractId, DISPUTED_INDEX, treasury.publicKey(), 'ensayo|disputa del hito 2'), treasury, contractId);
  const distributions = disputeSplit(REHEARSAL_AMOUNTS[DISPUTED_INDEX], supplier.publicKey(), treasury.publicKey());
  const sign = (xdr: string): string => {
    ctx.recorder.xdr('resolve-dispute', xdr);
    return signChecked(xdr, auditor, contractId);
  };
  const outcome = await resolveDispute({ escrowId: contractId, milestoneIndex: DISPUTED_INDEX, distributions },
    { tw: ctx.tw, signer: { publicKey: auditor.publicKey(), sign }, feeAccount: TW_PROTOCOL_FEE_ACCOUNT, nowSeconds: () => Math.floor(Date.now() / 1000) });
  report(ctx, 'resolve-dispute', outcome);
}

async function checkFinal(ctx: Ctx, contractId: string): Promise<void> {
  const escrow = await ctx.tw.getEscrow(contractId);
  const states = escrow.milestones.map((m) => ({ released: m.released, resolved: m.resolved, approvals: m.approvedBy.length }));
  ctx.log('info', 'FINAL_STATE', { balance: escrow.balance, milestones: JSON.stringify(states) });
  const ok = states[RELEASED_INDEX]?.released && states[DISPUTED_INDEX]?.resolved && states[HIGH_VALUE_INDEX]?.released;
  if (!ok) throw new RehearsalError('FINAL_STATE', 'el escrow no quedó con 1 liberado, 2 resuelto y 3 liberado (puede ser retraso del indexador: revisar el GET)');
}

async function fundTreasury(ctx: Ctx): Promise<void> {
  const usdc = new Asset('USDC', required('USDC_ISSUER'));
  const bought = await ensureUsdc(new Horizon.Server(required('STELLAR_HORIZON_URL')), ctx.keys.treasury, usdc, rehearsalTotal(), MAX_XLM_FOR_USDC);
  if (bought) ctx.log('info', 'USDC_BOUGHT', { tx: `${EXPLORER}/tx/${bought}` });
}

function recorderFor(engagementId: string): Recorder {
  if (!process.argv.includes(FIXTURES_FLAG)) return noRecorder;
  const fs = { mkdir: (dir: string) => mkdirSync(dir, { recursive: true }), write: (path: string, text: string) => writeFileSync(path, text) };
  return createRecorder(FIXTURES_DIR, { scale: 'rehearsal', engagementId, recordedAt: new Date().toISOString() }, fs);
}

async function main(log: Logger): Promise<void> {
  if (process.env['DEMO_SCALE'] !== 'rehearsal') throw new RehearsalError('WRONG_SCALE', 'rehearsal.ts solo corre con DEMO_SCALE=rehearsal');
  const engagementId = `ensayo-${Date.now()}`;
  const ctx = context(log, recorderFor(engagementId));
  await fundTreasury(ctx);
  const contractId = await deploy(ctx, engagementId);
  const { agent, treasury } = ctx.keys;
  await send(ctx, 'fund', ctx.ops.buildFund(contractId, treasury.publicKey(), rehearsalTotal()), treasury, contractId);
  await markCompleted(ctx, contractId, engagementId);
  await send(ctx, 'approve-and-release-1', ctx.tw.buildApproveAndRelease(contractId, RELEASED_INDEX, agent.publicKey()), agent, contractId);
  await disputeAndResolve(ctx, contractId);
  await send(ctx, 'approve-milestones-3', ctx.ops.buildApprove(contractId, treasury.publicKey(), [HIGH_VALUE_INDEX]), treasury, contractId);
  await send(ctx, 'approve-and-release-3', ctx.tw.buildApproveAndRelease(contractId, HIGH_VALUE_INDEX, agent.publicKey()), agent, contractId);
  await checkFinal(ctx, contractId);
  log('info', 'REHEARSAL_DONE', { contract: `${EXPLORER}/contract/${contractId}` });
}

const envFile = new URL('./.env', import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(fileURLToPath(envFile));
const log = createLogger('rehearsal');
try {
  await main(log);
} catch (error) {
  const code = error instanceof Error && 'code' in error ? String(error.code) : 'REHEARSAL_FAILED';
  log('error', code, { message: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
}
