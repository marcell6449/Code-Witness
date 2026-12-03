// R2 (PLAN_DE_EJECUCION.md, bloque 1 de B): ciclo completo de Trustless Work con montos de ensayo.
// deploy → fund → hitos completados → hito 1 liberado (1/1) → hito 2 disputado y resuelto →
// hito 3 aprobado 1/2 por la tesorería y liberado 2/2 por el agente. Usa AGENT_SECRET_KEY temporal (§5).
// Fail-closed: cualquier resultado no confirmado detiene el ensayo sin reintentar.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Tw } from '@code-witness/contracts';
import { createTw, createTwOps, TW_PROTOCOL_FEE_ACCOUNT, type TwOps } from '@code-witness/tw';
import { Asset, Horizon, Keypair } from '@stellar/stellar-sdk';
import { createLogger, type Logger } from './lib/log.ts';
import { DISPUTED_INDEX, disputeSplit, HIGH_VALUE_INDEX, REHEARSAL_AMOUNTS, rehearsalDeploy, rehearsalEvidence, rehearsalTotal, RELEASED_INDEX } from './lib/rehearsal-plan.ts';
import { resolveDispute } from './lib/resolve.ts';
import { signChecked } from './lib/sign-guard.ts';
import { ensureUsdc } from './lib/usdc.ts';

const MAX_XLM_FOR_USDC = '50';
const EXPLORER = 'https://stellar.expert/explorer/testnet';

class RehearsalError extends Error {
  constructor(readonly code: 'WRONG_SCALE' | 'MISSING_ENV' | 'TX_NOT_CONFIRMED' | 'FINAL_STATE', detail: string) { super(detail); }
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new RehearsalError('MISSING_ENV', `falta ${name} en scripts/.env`);
  return value;
}

interface Ctx { tw: Tw; ops: TwOps; log: Logger; keys: Record<'admin' | 'agent' | 'treasury' | 'supplier' | 'auditor', Keypair>; platform: string }

function context(log: Logger): Ctx {
  const config = { baseUrl: required('TW_BASE_URL'), apiKey: required('TW_API_KEY') };
  const pair = (name: string) => Keypair.fromSecret(required(name));
  return {
    tw: createTw(config), ops: createTwOps(config), log, platform: required('PLATFORM_PUBKEY'),
    keys: { admin: pair('ADMIN_SECRET_KEY'), agent: pair('AGENT_SECRET_KEY'), treasury: pair('TEST_TREASURY_SECRET_KEY'), supplier: pair('SUPPLIER_SECRET_KEY'), auditor: pair('AUDITOR_SECRET_KEY') },
  };
}

async function send(ctx: Ctx, step: string, built: Promise<{ unsignedXdr: string }>, signer: Keypair, contractId: string, expectedFn?: string): Promise<void> {
  const outcome = await ctx.tw.submit(signChecked((await built).unsignedXdr, signer, contractId, expectedFn));
  ctx.log(outcome.status === 'SUCCESS' ? 'info' : 'error', 'STEP', { step, status: outcome.status, tx: `${EXPLORER}/tx/${outcome.hash}` });
  if (outcome.status !== 'SUCCESS') throw new RehearsalError('TX_NOT_CONFIRMED', `${step}: ${outcome.status}; consultar ${outcome.hash} antes de cualquier otra acción`);
}

async function waitForIndexer(ctx: Ctx, contractId: string): Promise<void> {
  for (let i = 0; i < 6; i++) {
    try { await ctx.tw.getEscrow(contractId); return; } catch { await new Promise((r) => setTimeout(r, 2_000)); }
  }
}

async function deploy(ctx: Ctx, engagementId: string): Promise<string> {
  const { keys } = ctx;
  const accounts = { admin: keys.admin.publicKey(), agent: keys.agent.publicKey(), treasury: keys.treasury.publicKey(), platform: ctx.platform, supplier: keys.supplier.publicKey(), auditor: keys.auditor.publicKey() };
  const built = await ctx.ops.buildDeploy(rehearsalDeploy(accounts, required('USDC_ISSUER'), engagementId));
  const outcome = await ctx.ops.submitDeploy(signChecked(built.unsignedXdr, keys.admin, null));
  const contractId = outcome.contractId ?? built.contractId;
  ctx.log(outcome.status === 'SUCCESS' ? 'info' : 'error', 'STEP', { step: 'deploy', status: outcome.status, contract: `${EXPLORER}/contract/${contractId}`, tx: `${EXPLORER}/tx/${outcome.hash}` });
  if (outcome.status !== 'SUCCESS' || contractId !== built.contractId) throw new RehearsalError('TX_NOT_CONFIRMED', `deploy: ${outcome.status}; consultar ${outcome.hash}`);
  if (outcome.contractId === null) await waitForIndexer(ctx, contractId);
  return contractId;
}

async function markCompleted(ctx: Ctx, contractId: string, engagementId: string): Promise<void> {
  const updates = REHEARSAL_AMOUNTS.map((_, index) => ({ index, newStatus: 'completed', newEvidence: rehearsalEvidence(engagementId, index) }));
  await send(ctx, 'change-milestone-status', ctx.ops.buildChangeStatus(contractId, ctx.keys.supplier.publicKey(), updates), ctx.keys.supplier, contractId);
}

async function disputeAndResolve(ctx: Ctx, contractId: string): Promise<void> {
  const { treasury, auditor, supplier } = ctx.keys;
  await send(ctx, 'dispute-milestones', ctx.tw.buildDispute(contractId, DISPUTED_INDEX, treasury.publicKey(), 'ensayo|disputa del hito 2'), treasury, contractId, 'dispute_milestones');
  const distributions = disputeSplit(REHEARSAL_AMOUNTS[DISPUTED_INDEX], supplier.publicKey(), treasury.publicKey());
  const signer = { publicKey: auditor.publicKey(), sign: (xdr: string) => signChecked(xdr, auditor, contractId, 'resolve_dispute') };
  const outcome = await resolveDispute({ escrowId: contractId, milestoneIndex: DISPUTED_INDEX, distributions },
    { tw: ctx.tw, signer, feeAccount: TW_PROTOCOL_FEE_ACCOUNT, nowSeconds: () => Math.floor(Date.now() / 1000) });
  ctx.log(outcome.status === 'SUCCESS' ? 'info' : 'error', 'STEP', { step: 'resolve-dispute', status: outcome.status, tx: `${EXPLORER}/tx/${outcome.hash}` });
  if (outcome.status !== 'SUCCESS') throw new RehearsalError('TX_NOT_CONFIRMED', `resolve-dispute: consultar ${outcome.hash}`);
}

async function checkFinal(ctx: Ctx, contractId: string): Promise<void> {
  const escrow = await ctx.tw.getEscrow(contractId);
  const states = escrow.milestones.map((m) => ({ released: m.released, resolved: m.resolved, approvals: m.approvedBy.length }));
  ctx.log('info', 'FINAL_STATE', { balance: escrow.balance, milestones: JSON.stringify(states) });
  const ok = states[RELEASED_INDEX]?.released && states[DISPUTED_INDEX]?.resolved && states[HIGH_VALUE_INDEX]?.released;
  if (!ok) throw new RehearsalError('FINAL_STATE', 'el escrow no quedó con 1 liberado, 2 resuelto y 3 liberado (puede ser retraso del indexador: revisar el GET)');
}

async function main(log: Logger): Promise<void> {
  if (process.env['DEMO_SCALE'] !== 'rehearsal') throw new RehearsalError('WRONG_SCALE', 'rehearsal.ts solo corre con DEMO_SCALE=rehearsal');
  const ctx = context(log);
  const usdc = new Asset('USDC', required('USDC_ISSUER'));
  const bought = await ensureUsdc(new Horizon.Server(required('STELLAR_HORIZON_URL')), ctx.keys.treasury, usdc, rehearsalTotal(), MAX_XLM_FOR_USDC);
  if (bought) log('info', 'USDC_BOUGHT', { tx: `${EXPLORER}/tx/${bought}` });
  const engagementId = `ensayo-${Date.now()}`;
  const contractId = await deploy(ctx, engagementId);
  const { agent, treasury } = ctx.keys;
  await send(ctx, 'fund', ctx.ops.buildFund(contractId, treasury.publicKey(), rehearsalTotal()), treasury, contractId, 'fund_escrow');
  await markCompleted(ctx, contractId, engagementId);
  await send(ctx, 'approve-and-release hito 1 (1/1)', ctx.tw.buildApproveAndRelease(contractId, RELEASED_INDEX, agent.publicKey()), agent, contractId);
  await disputeAndResolve(ctx, contractId);
  await send(ctx, 'approve-milestones hito 3 (1/2)', ctx.ops.buildApprove(contractId, treasury.publicKey(), [HIGH_VALUE_INDEX]), treasury, contractId, 'approve_milestones');
  await send(ctx, 'approve-and-release hito 3 (2/2)', ctx.tw.buildApproveAndRelease(contractId, HIGH_VALUE_INDEX, agent.publicKey()), agent, contractId);
  await checkFinal(ctx, contractId);
  log('info', 'REHEARSAL_DONE', { contract: `${EXPLORER}/contract/${contractId}` });
}

const envFile = new URL('./.env', import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(fileURLToPath(envFile));
const log = createLogger('rehearsal');
try {
  await main(log);
} catch (error) {
  const code = error instanceof RehearsalError ? error.code : 'REHEARSAL_FAILED';
  log('error', code, { message: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
}
