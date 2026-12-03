// Revisión humana de un hito bloqueado por resultado incierto (CLAUDE.md §7 G5). Consulta la tx guardada en
// Stellar RPC y en Horizon y solo consume (éxito) o libera (fallo, o vencido su maxTime sin incluirse).
// Sin --apply solo informa. Uso: tsx scripts/resolve-reservation.ts --escrow C... --milestone 1 [--apply]
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { blockedReservation, consumeReservation, createPool, releaseReservation, updateAction } from '@code-witness/db';
import { Networks, TransactionBuilder, rpc } from '@stellar/stellar-sdk';
import { decide, horizonLookup, maxTimeOf, type Lookup } from './lib/reservation.ts';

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

async function main(): Promise<void> {
  const envFile = new URL('./.env', import.meta.url);
  if (existsSync(envFile)) process.loadEnvFile(fileURLToPath(envFile));
  const { ref, apply } = readArgs();
  const pool = createPool(required('DATABASE_URL'));
  try {
    const blocked = await blockedReservation(pool, ref);
    if (blocked === null) return void console.log('el hito no tiene una reserva bloqueada');
    const [rpcStatus, horizonStatus] = await Promise.all([rpcLookup(required('STELLAR_RPC_URL'), blocked.txHash), horizonLookup(required('STELLAR_HORIZON_URL'), blocked.txHash)]);
    const maxTime = maxTimeOf(TransactionBuilder.fromXDR(blocked.signedXdr, Networks.TESTNET));
    const decision = decide({ rpc: rpcStatus, horizon: horizonStatus, nowSeconds: Math.floor(Date.now() / 1000), maxTime });
    console.log(`tx ${blocked.txHash}: RPC ${rpcStatus}, Horizon ${horizonStatus}, maxTime ${maxTime ?? '—'} → ${decision.action} (${decision.reason})`);
    if (!apply || decision.action === 'keep') return void console.log(apply ? 'el bloqueo sigue' : 'sin --apply: no se cambia nada');
    if (decision.action === 'consume') await consumeReservation(pool, blocked.receiptIds, ref);
    else await releaseReservation(pool, blocked.receiptIds, ref);
    await updateAction(pool, blocked.actionId, decision.action === 'consume' ? 'success' : 'failed');
    console.log(decision.action === 'consume' ? 'reserva consumida' : 'reserva liberada: el hito puede volver a pasar por la compuerta');
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
