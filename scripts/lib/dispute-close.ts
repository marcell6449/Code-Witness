// Cierre de una disputa con resultado incierto (docs/decisiones.md D2): como resolve-reservation, consulta la
// tx guardada por hash y solo la marca con prueba de éxito, de fallo o de vencimiento sin inclusión.
// El alertId lo aporta la persona; aquí solo se exige que sea el que quedó firmado en la reason.
import type { DisputeAuditRecord, PendingDispute } from '@code-witness/db';
import type { MilestoneRef } from '@code-witness/core';
import { Address, Networks, Transaction, TransactionBuilder, scValToNative } from '@stellar/stellar-sdk';
import { decide, maxTimeOf, type Decision, type Lookup } from './reservation.ts';

export class DisputeCloseError extends Error {
  constructor(readonly code: 'BAD_XDR' | 'HASH_MISMATCH' | 'NOT_THIS_DISPUTE' | 'ALERT_MISMATCH', detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'DisputeCloseError';
  }
}

export interface DisputeXdr { txHash: string; maxTime: number | null; contractId: string; milestones: number[]; reason: string }

function parseTransaction(signedXdr: string): Transaction {
  try {
    const tx = TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET);
    if (tx instanceof Transaction) return tx;
  } catch (error) {
    throw new DisputeCloseError('BAD_XDR', `no se pudo decodificar: ${error instanceof Error ? error.message : String(error)}`);
  }
  throw new DisputeCloseError('BAD_XDR', 'no es una transacción v1');
}

export function readDisputeXdr(signedXdr: string): DisputeXdr {
  const tx = parseTransaction(signedXdr);
  const [operation] = tx.operations;
  if (tx.operations.length !== 1 || operation?.type !== 'invokeHostFunction') throw new DisputeCloseError('BAD_XDR', 'no es una invocación única');
  const call = operation.func.invokeContract();
  const [, indexes, reason] = call.args().map((arg): unknown => scValToNative(arg));
  if (call.functionName().toString() !== 'dispute_milestones' || !Array.isArray(indexes) || typeof reason !== 'string') {
    throw new DisputeCloseError('BAD_XDR', 'no es dispute_milestones(signer, hitos, reason)');
  }
  return {
    txHash: Buffer.from(tx.hash()).toString('hex'), maxTime: maxTimeOf(tx),
    contractId: Address.fromScAddress(call.contractAddress()).toString(), milestones: indexes.map(Number), reason,
  };
}

/** Comprueba que la acción guardada es la disputa que la persona dice cerrar; devuelve la raíz firmada. */
function checkStored(found: PendingDispute, ref: MilestoneRef, alertId: string): { maxTime: number | null; root: string } {
  const read = readDisputeXdr(found.signedXdr);
  if (read.txHash !== found.txHash) throw new DisputeCloseError('HASH_MISMATCH', 'el tx_hash guardado no es el del XDR guardado');
  if (read.contractId !== ref.escrowId || read.milestones.length !== 1 || read.milestones[0] !== ref.milestoneIndex) {
    throw new DisputeCloseError('NOT_THIS_DISPUTE', 'el XDR guardado es de otro escrow o hito');
  }
  const [signedAlert, root, ...rest] = read.reason.split('|');
  if (signedAlert !== alertId || root === undefined || !/^[0-9a-f]{64}$/.test(root) || rest.length > 0) {
    throw new DisputeCloseError('ALERT_MISMATCH', 'la reason firmada no es <alertId>|<merkleRoot> con el alertId indicado');
  }
  return { maxTime: read.maxTime, root };
}

export interface CloseDeps {
  findPending(ref: MilestoneRef): Promise<PendingDispute | null>;
  lookupRpc(txHash: string): Promise<Lookup>;
  lookupHorizon(txHash: string): Promise<Lookup>;
  nowSeconds(): number;
  settle(actionId: number, record: DisputeAuditRecord, status: 'success' | 'failed'): Promise<boolean>;
}

export interface CloseRequest { ref: MilestoneRef; alertId: string; apply: boolean }
export interface CloseResult { outcome: 'none' | 'open' | 'success' | 'failed'; message: string }

function auditOf(ref: MilestoneRef, decision: Decision, txHash: string, root: string): DisputeAuditRecord {
  const ok = decision.action === 'consume';
  const failures = ok ? [] : [{ rule: 'DISPUTE_FAILED', detail: `tx ${txHash}: ${decision.reason}` }];
  return { ref, ok, failures, merkleRootHex: root };
}

async function apply(request: CloseRequest, found: PendingDispute, root: string, decision: Decision, deps: CloseDeps, report: string): Promise<CloseResult> {
  if (!request.apply) return { outcome: 'open', message: `${report} · sin --apply: no se cambia nada` };
  if (decision.action === 'keep') return { outcome: 'open', message: `${report} · la disputa sigue abierta` };
  const status = decision.action === 'consume' ? 'success' : 'failed';
  const settled = await deps.settle(found.actionId, auditOf(request.ref, decision, found.txHash, root), status);
  return settled ? { outcome: status, message: `${report} · disputa cerrada como ${status}` }
    : { outcome: 'open', message: `${report} · la acción cambió mientras se consultaba: no se toca` };
}

export async function closeUncertainDispute(request: CloseRequest, deps: CloseDeps): Promise<CloseResult> {
  const found = await deps.findPending(request.ref);
  if (found === null) return { outcome: 'none', message: 'el hito no tiene una disputa pendiente' };
  const { maxTime, root } = checkStored(found, request.ref, request.alertId);
  const [rpc, horizon] = await Promise.all([deps.lookupRpc(found.txHash), deps.lookupHorizon(found.txHash)]);
  const decision = decide({ rpc, horizon, nowSeconds: deps.nowSeconds(), maxTime });
  const report = `disputa ${found.status}, tx ${found.txHash}: RPC ${rpc}, Horizon ${horizon} (${decision.reason})`;
  return apply(request, found, root, decision, deps, report);
}
