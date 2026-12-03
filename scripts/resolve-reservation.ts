// Revisión humana de un hito bloqueado por resultado incierto (CLAUDE.md §7 G5). Consulta la tx guardada en
// Stellar RPC y en Horizon y solo consume (éxito) o libera (fallo, o vencido su maxTime sin incluirse).
// Una reserva sin fila en escrow_actions (caída tras reservar) se resuelve con lib/orphan-reservation.ts.
// Sin --apply solo informa. Uso: tsx scripts/resolve-reservation.ts --escrow C... --milestone 1 [--apply]
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type { MilestoneRef } from '@code-witness/core';
import {
  blockedReservation, consumeReservation, createPool, orphanReservation, recordedTxHashes, releaseReservation, settleOrphan, updateAction,
  type BlockedReservation, type OrphanReservation,
} from '@code-witness/db';
import { createTw } from '@code-witness/tw';
import { Networks, TransactionBuilder, rpc } from '@stellar/stellar-sdk';
import { decideOrphan, scanAgentPayments } from './lib/orphan-reservation.ts';
import { decide, horizonLookup, maxTimeOf, type Decision, type Lookup } from './lib/reservation.ts';

type Pool = ReturnType<typeof createPool>;

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`falta la variable ${name} en scripts/.env`);
  return value;
}

async function rpcLookup(rpcUrl: string, txHash: string): Promise<Lookup> {
  try {
    const found = await new rpc.Server(rpcUrl).getTransaction(txHash);
    if (found.status === rpc.Api.GetTransactionStatus.SUCCESS) return 'SUCCESS';
    if (found.status === rpc.Api.GetTransactionStatus.FAILED) return 'FAILED';
    return 'NOT_FOUND';
  } catch {
    return 'ERROR';
  }
}

function readArgs(): { ref: { escrowId: string; milestoneIndex: number }; apply: boolean } {
  const { values } = parseArgs({ options: { escrow: { type: 'string' }, milestone: { type: 'string' }, apply: { type: 'boolean', default: false } } });
  const milestoneIndex = Number(values.milestone);
  if (!values.escrow || !Number.isInteger(milestoneIndex)) throw new Error('uso: --escrow C... --milestone N [--apply]');
  return { ref: { escrowId: values.escrow, milestoneIndex }, apply: values.apply === true };
}

const keptReason = (apply: boolean, decision: Decision): string | null =>
  !apply ? 'sin --apply: no se cambia nada' : decision.action === 'keep' ? 'el bloqueo sigue' : null;

const done = (action: Decision['action']): string =>
  action === 'consume' ? 'reserva consumida' : 'reserva liberada: el hito puede volver a pasar por la compuerta';

async function resolveRecorded(pool: Pool, ref: MilestoneRef, blocked: BlockedReservation, apply: boolean): Promise<string> {
  const [rpcStatus, horizonStatus] = await Promise.all([rpcLookup(required('STELLAR_RPC_URL'), blocked.txHash), horizonLookup(required('STELLAR_HORIZON_URL'), blocked.txHash)]);
  const maxTime = maxTimeOf(TransactionBuilder.fromXDR(blocked.signedXdr, Networks.TESTNET));
  const decision = decide({ rpc: rpcStatus, horizon: horizonStatus, nowSeconds: Math.floor(Date.now() / 1000), maxTime });
  console.log(`tx ${blocked.txHash}: RPC ${rpcStatus}, Horizon ${horizonStatus}, maxTime ${maxTime ?? '—'} → ${decision.action} (${decision.reason})`);
  const kept = keptReason(apply, decision);
  if (kept !== null) return kept;
  if (decision.action === 'consume') await consumeReservation(pool, blocked.receiptIds, ref);
  else await releaseReservation(pool, blocked.receiptIds, ref);
  await updateAction(pool, blocked.actionId, decision.action === 'consume' ? 'success' : 'failed');
  return done(decision.action);
}

async function releasedOnChain(ref: MilestoneRef): Promise<boolean | null> {
  const tw = createTw({ baseUrl: required('TW_BASE_URL'), apiKey: required('TW_API_KEY') });
  try {
    const escrow = await tw.getEscrow(ref.escrowId);
    return escrow.milestones.find((milestone) => milestone.index === ref.milestoneIndex)?.released ?? null;
  } catch (error) {
    console.error(`lectura del escrow fallida: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

async function rpcCloseTime(rpcUrl: string): Promise<number | null> {
  try {
    const closeTime = Number((await new rpc.Server(rpcUrl).getLatestLedger()).closeTime);
    return Number.isSafeInteger(closeTime) && closeTime > 0 ? closeTime : null;
  } catch (error) {
    console.error(`RPC no respondió: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

async function orphanDecision(pool: Pool, ref: MilestoneRef, reservedAt: number): Promise<Decision> {
  const input = { horizonUrl: required('STELLAR_HORIZON_URL'), agent: required('AGENT_PUBKEY'), since: reservedAt, known: await recordedTxHashes(pool, ref) };
  const [released, closeTime, scan] = await Promise.all([releasedOnChain(ref), rpcCloseTime(required('STELLAR_RPC_URL')), scanAgentPayments(input)]);
  const decision = decideOrphan({ reservedAt, released, rpcCloseTime: closeTime, scan });
  console.log(`reserva sin acción registrada (${new Date(reservedAt * 1000).toISOString()}): liberado ${released ?? '?'}, Horizon ${scan.status} → ${decision.action} (${decision.reason})`);
  return decision;
}

async function resolveOrphan(pool: Pool, ref: MilestoneRef, orphan: OrphanReservation, apply: boolean): Promise<string> {
  const decision = await orphanDecision(pool, ref, orphan.reservedAtSeconds);
  const kept = keptReason(apply, decision);
  if (kept !== null || decision.action === 'keep') return kept ?? 'el bloqueo sigue';
  return (await settleOrphan(pool, ref, orphan, decision.action)) ? done(decision.action) : 'la reserva cambió mientras se revisaba: no se toca';
}

async function resolveMilestone(pool: Pool, ref: MilestoneRef, apply: boolean): Promise<string> {
  const blocked = await blockedReservation(pool, ref);
  if (blocked !== null) return resolveRecorded(pool, ref, blocked, apply);
  const orphan = await orphanReservation(pool, ref);
  return orphan === null ? 'el hito no tiene una reserva bloqueada' : resolveOrphan(pool, ref, orphan, apply);
}

async function main(): Promise<void> {
  const envFile = new URL('./.env', import.meta.url);
  if (existsSync(envFile)) process.loadEnvFile(fileURLToPath(envFile));
  const { ref, apply } = readArgs();
  const pool = createPool(required('DATABASE_URL'));
  try {
    console.log(await resolveMilestone(pool, ref, apply));
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
