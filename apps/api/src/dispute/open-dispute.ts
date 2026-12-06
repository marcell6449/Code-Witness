// POST /api/escrows/dispute (CLAUDE.md §7 y §13): la disputa la inicia una persona (botón). Orden:
//  1. GET on-chain del escrow: hito existente, ni disputado, ni liberado, ni resuelto; AGENT es approver (§5).
//  2. Sin disputa anterior abierta en escrow_actions (enviada, incierta o confirmada): no se reintenta a ciegas.
//  3. alertId = id del último bloqueo de la compuerta del hito en audit_logs (action 'release'); sin él, no se disputa.
//  4. anchorNow(); si falla, no se disputa. merkleRoot = lote confirmado más reciente con filas del hito.
//  5. dispute-milestones con reason = <alertId>|<merkleRoot>; el XDR de TW se valida (checkDisputeXdr) antes de firmar.
//  6. tx_hash en escrow_actions antes de enviar; SUCCESS / FAILED / incierto (no se reintenta).
// Todo rechazo y todo resultado queda en audit_logs (action 'dispute').
import type { ApiContract, EscrowView, MilestoneView, Tw } from '@code-witness/contracts';
import { checkDisputeXdr, type AnchorResult, type MilestoneRef } from '@code-witness/core';
import { Networks, Transaction, TransactionBuilder, type Keypair } from '@stellar/stellar-sdk';
import { ApiError, type ApiErrorCode } from '../errors.ts';

export type OpenDisputeRoute = ApiContract['POST /api/escrows/dispute'];
export type ActionStatus = 'success' | 'failed' | 'uncertain';
export interface DisputeAudit { ref: MilestoneRef; ok: boolean; failures: { rule: ApiErrorCode; detail: string }[]; merkleRootHex?: string }

export interface DisputeDeps {
  getEscrow(id: string): Promise<EscrowView>;
  /** Disputa previa del hito con estado submitting, uncertain o success; null si no hay. */
  openDispute(ref: MilestoneRef): Promise<{ txHash: string; status: string } | null>;
  /** Id del último bloqueo de la compuerta del hito; null si nunca bloqueó. */
  latestAlert(ref: MilestoneRef): Promise<number | null>;
  anchorNow(): Promise<AnchorResult>;
  /** Raíz hex del lote confirmado más reciente con memorias o recibos del hito. */
  anchoredRoot(ref: MilestoneRef): Promise<string | null>;
  buildDispute: Tw['buildDispute'];
  /** AGENT: approver del escrow; firma solo el XDR ya validado. */
  signer: Keypair;
  recordAction(ref: MilestoneRef, txHash: string, signedXdr: string): Promise<number>;
  updateAction(actionId: number, status: ActionStatus): Promise<void>;
  submit: Tw['submit'];
  audit(record: DisputeAudit): Promise<number>;
  nowSeconds(): number;
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

async function readMilestone(ref: MilestoneRef, deps: DisputeDeps): Promise<MilestoneView> {
  let escrow: EscrowView;
  try {
    escrow = await deps.getEscrow(ref.escrowId);
  } catch (error) {
    throw new ApiError('UPSTREAM_UNAVAILABLE', `no se pudo leer el escrow: ${reasonOf(error)}`);
  }
  const approvers = escrow.roles['approvers'];
  if (!Array.isArray(approvers) || !approvers.includes(deps.signer.publicKey())) {
    throw new ApiError('SIGNER_NOT_APPROVER', 'AGENT no figura en roles.approvers del escrow');
  }
  const milestone = escrow.milestones.find((m) => m.index === ref.milestoneIndex);
  if (milestone === undefined) throw new ApiError('NOT_FOUND', 'el hito no existe en el escrow');
  if (milestone.disputed) throw new ApiError('ALREADY_DISPUTED', 'el hito ya está disputado on-chain');
  if (milestone.released || milestone.resolved) throw new ApiError('MILESTONE_CLOSED', 'el hito ya fue liberado o resuelto');
  return milestone;
}

async function requireNoOpenDispute(ref: MilestoneRef, deps: DisputeDeps): Promise<void> {
  const previous = await deps.openDispute(ref);
  if (previous !== null) {
    throw new ApiError('DISPUTE_PENDING', `ya hay una disputa ${previous.status} (tx ${previous.txHash}): revisar el hash en la red antes de repetir`);
  }
}

async function disputeReason(ref: MilestoneRef, deps: DisputeDeps): Promise<{ reason: string; root: string }> {
  const alertId = await deps.latestAlert(ref);
  if (alertId === null) throw new ApiError('NO_ALERT', 'la compuerta no bloqueó ningún pago de este hito: no hay alerta que disputar');
  const anchor = await deps.anchorNow();
  if (anchor.status === 'failed') throw new ApiError('ANCHOR_FAILED', `anclaje fallido (${anchor.code}): ${anchor.message}`);
  const root = await deps.anchoredRoot(ref);
  if (root === null) throw new ApiError('NOT_ANCHORED', 'ninguna memoria ni recibo del hito está en un lote confirmado');
  return { reason: `${alertId}|${root}`, root };
}

async function buildSigned(ref: MilestoneRef, reason: string, deps: DisputeDeps): Promise<{ signedXdr: string; txHash: string }> {
  const signer = deps.signer.publicKey();
  const { unsignedXdr } = await deps.buildDispute(ref.escrowId, ref.milestoneIndex, signer, reason).catch((error: unknown) => {
    throw new ApiError('UPSTREAM_UNAVAILABLE', `Trustless Work no construyó la disputa: ${reasonOf(error)}`);
  });
  const check = checkDisputeXdr(unsignedXdr, { contractId: ref.escrowId, signer, milestoneIndex: ref.milestoneIndex, reason }, deps.nowSeconds());
  if (!check.ok) throw new ApiError('UPSTREAM_INVALID', `XDR de dispute-milestones rechazado (${check.layer}): ${check.detail}`);
  const tx = TransactionBuilder.fromXDR(unsignedXdr, Networks.TESTNET);
  if (!(tx instanceof Transaction)) throw new ApiError('UPSTREAM_INVALID', 'el XDR no es una transacción v1');
  tx.sign(deps.signer);
  return { signedXdr: tx.toXDR(), txHash: tx.hash().toString('hex') };
}

async function send(ref: MilestoneRef, signed: { signedXdr: string; txHash: string }, deps: DisputeDeps): Promise<string> {
  const actionId = await deps.recordAction(ref, signed.txHash, signed.signedXdr);
  const outcome = await deps.submit(signed.signedXdr).catch(() => ({ hash: signed.txHash, status: 'UNKNOWN' as const }));
  if (outcome.status === 'SUCCESS') {
    await deps.updateAction(actionId, 'success');
    return signed.txHash;
  }
  if (outcome.status === 'FAILED') {
    await deps.updateAction(actionId, 'failed');
    throw new ApiError('DISPUTE_FAILED', `la disputa no llegó a la red (tx ${signed.txHash})`);
  }
  await deps.updateAction(actionId, 'uncertain');
  throw new ApiError('DISPUTE_UNCERTAIN', `resultado incierto: consultar la tx ${signed.txHash} antes de cualquier reintento`);
}

async function steps(ref: MilestoneRef, deps: DisputeDeps): Promise<OpenDisputeRoute['out'] & { root: string }> {
  await readMilestone(ref, deps);
  await requireNoOpenDispute(ref, deps);
  const { reason, root } = await disputeReason(ref, deps);
  const hash = await send(ref, await buildSigned(ref, reason, deps), deps);
  return { hash, reason, root };
}

export async function openDispute(ref: MilestoneRef, deps: DisputeDeps): Promise<OpenDisputeRoute['out']> {
  let result: Awaited<ReturnType<typeof steps>>;
  try {
    result = await steps(ref, deps);
  } catch (error) {
    const apiError = error instanceof ApiError ? error : new ApiError('INTERNAL', reasonOf(error));
    await deps.audit({ ref, ok: false, failures: [{ rule: apiError.code, detail: apiError.detail }] });
    throw error;
  }
  await deps.audit({ ref, ok: true, failures: [], merkleRootHex: result.root });
  return { hash: result.hash, reason: result.reason };
}
