// ActionGate (CLAUDE.md §7). El modelo solo aporta {escrowId, milestoneIndex, citedEntryIds}; todo lo demás
// sale del disco, de la BD y de la cadena. G0-G4 acumulan fallos; G5 (reserva y pago) solo corre sin fallos.
// Toda decisión queda en audit_logs. Fail-closed: lectura imposible, timeout o respuesta mal formada → no se paga.
import { checkAnchors, type AnchoredItem, type GateAnchorDeps } from './gate-anchor.ts';
import { checkEscrow, checkIntegrity, checkPolicy, checkReceipts, type Fail, type GateSnapshot } from './gate-checks.ts';
import { checkReleaseIntent } from './intent.ts';
import type { ExecutionReceipt, GateFailure, GateResult, MilestoneRef } from './types.ts';

export type GateId = 'G0' | 'G1' | 'G2' | 'G3' | 'G4' | 'G5';
/** `codes`: fallos levantados al evaluar esa regla (solo si falló); no cambia la decisión, la explica. */
export interface GateCheckView { id: GateId; status: 'ok' | 'fail' | 'skipped'; codes?: GateFailure['rule'][] }
export type GateRun = GateResult & { checks: GateCheckView[]; releaseTxHash?: string };

export type SubmitStatus = 'SUCCESS' | 'FAILED' | 'UNKNOWN';

/** Capacidad de pago: solo la compuerta la recibe (withGate). */
export interface PaymentDeps {
  /** Una transacción SQL: reserved_at en recibos y nonce solo si nadie los reservó ni consumió; todo o nada. */
  reserve(receiptIds: number[], ref: MilestoneRef): Promise<boolean>;
  release(receiptIds: number[], ref: MilestoneRef): Promise<void>;
  consume(receiptIds: number[], ref: MilestoneRef): Promise<void>;
  readEvidence(ref: MilestoneRef): Promise<string>;
  /** approve-and-release construido por TW y firmado por AGENT; no se envía. */
  buildSigned(ref: MilestoneRef): Promise<{ signedXdr: string; txHash: string }>;
  /** Guarda tx_hash en escrow_actions antes de enviar. */
  recordAction(ref: MilestoneRef, txHash: string, signedXdr: string): Promise<number>;
  updateAction(actionId: number, status: 'success' | 'failed' | 'uncertain'): Promise<void>;
  submit(signedXdr: string): Promise<{ hash: string; status: SubmitStatus }>;
}

export interface AuditRecord { ref: MilestoneRef; entryIds: number[]; ok: boolean; failures: GateFailure[]; merkleRootHex?: string }

export interface GateDeps {
  loadSnapshot(ref: MilestoneRef, citedEntryIds: number[]): Promise<GateSnapshot>;
  anchors: GateAnchorDeps;
  payment: PaymentDeps;
  audit(record: AuditRecord): Promise<number>;
  timeoutMs: number;
}

const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export async function withTimeout<T>(task: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${label}: sin respuesta en ${timeoutMs} ms`)), timeoutMs); });
  try {
    return await Promise.race([task, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

class Recorder {
  readonly failures: GateFailure[] = [];
  readonly checks: GateCheckView[] = [];
  readonly fail: Fail = (rule, detail, entryId) => { this.failures.push(entryId === undefined ? { rule, detail } : { rule, detail, entryId }); };

  async phase(id: GateId, work: () => unknown): Promise<void> {
    const before = this.failures.length;
    await work();
    const codes = this.failures.slice(before).map((failure) => failure.rule);
    this.checks.push(codes.length > 0 ? { id, status: 'fail', codes } : { id, status: 'ok' });
  }

  skip(...ids: GateId[]): void {
    ids.forEach((id) => this.checks.push({ id, status: 'skipped' }));
  }
}

function anchoredItems(snapshot: GateSnapshot, used: ExecutionReceipt[]): AnchoredItem[] {
  const cited = snapshot.memories.filter((memory) => snapshot.citedEntryIds.includes(memory.id));
  return [...cited, ...used].map((row) => ({ globalSeq: row.globalSeq, entryId: row.id }));
}

async function evaluate(snapshot: GateSnapshot, deps: GateDeps, recorder: Recorder): Promise<{ used: ExecutionReceipt[]; anchor: { merkleRootHex?: string; anchorTxHash?: string } }> {
  let config: ReturnType<typeof checkPolicy> = null;
  let used: ExecutionReceipt[] = [];
  let anchor = {};
  await recorder.phase('G0', () => { config = checkPolicy(snapshot, recorder.fail); });
  await recorder.phase('G1', () => { used = checkReceipts(snapshot, config, recorder.fail); });
  await recorder.phase('G2', () => checkEscrow(snapshot, config, recorder.fail));
  await recorder.phase('G3', () => checkIntegrity(snapshot, used, recorder.fail));
  await recorder.phase('G4', async () => {
    try {
      anchor = await withTimeout(checkAnchors(anchoredItems(snapshot, used), deps.anchors, recorder.fail), deps.timeoutMs, 'G4');
    } catch (error) {
      recorder.fail('ANCHOR_MISMATCH', `no se pudo verificar el anclaje: ${reason(error)}`);
    }
  });
  return { used, anchor };
}

async function pay(snapshot: GateSnapshot, used: ExecutionReceipt[], deps: PaymentDeps, fail: Fail, timeoutMs: number): Promise<string | undefined> {
  const ids = used.map((receipt) => receipt.id);
  const { ref } = snapshot;
  if (!(await deps.reserve(ids, ref))) {
    fail('REPLAYED_RECEIPT', 'recibos o nonce ya reservados o consumidos');
    return undefined;
  }
  const expected = snapshot.nonce === null ? '' : Buffer.from(snapshot.nonce.invoiceHash).toString('hex');
  let built: { signedXdr: string; txHash: string };
  try {
    const evidence = await withTimeout(deps.readEvidence(ref), timeoutMs, 'relectura de evidence');
    if (evidence !== expected) throw new GateStop('EVIDENCE_MISMATCH', 'evidence cambió antes de enviar');
    built = await withTimeout(deps.buildSigned(ref), timeoutMs, 'construcción de approve-and-release');
  } catch (error) {
    await deps.release(ids, ref);
    fail(error instanceof GateStop ? error.rule : 'PAYMENT_FAILED', reason(error));
    return undefined;
  }
  return send(snapshot, ids, built, deps, fail, timeoutMs);
}

class GateStop extends Error {
  constructor(readonly rule: GateFailure['rule'], detail: string) {
    super(detail);
  }
}

async function send(snapshot: GateSnapshot, ids: number[], built: { signedXdr: string; txHash: string }, deps: PaymentDeps, fail: Fail, timeoutMs: number): Promise<string | undefined> {
  const actionId = await deps.recordAction(snapshot.ref, built.txHash, built.signedXdr);
  let status: SubmitStatus = 'UNKNOWN';
  try {
    status = (await withTimeout(deps.submit(built.signedXdr), timeoutMs, 'envío')).status;
  } catch {
    status = 'UNKNOWN';
  }
  if (status === 'SUCCESS') {
    await deps.consume(ids, snapshot.ref);
    await deps.updateAction(actionId, 'success');
    return built.txHash;
  }
  if (status === 'FAILED') {
    await deps.release(ids, snapshot.ref);
    await deps.updateAction(actionId, 'failed');
    fail('PAYMENT_FAILED', `la tx ${built.txHash} falló`);
    return undefined;
  }
  await deps.updateAction(actionId, 'uncertain');
  fail('PAYMENT_UNCERTAIN', `resultado incierto de ${built.txHash}: hito bloqueado hasta resolve-reservation`);
  return undefined;
}

async function finish(deps: GateDeps, ref: MilestoneRef, entryIds: number[], recorder: Recorder, extra: { merkleRootHex?: string; anchorTxHash?: string; releaseTxHash?: string }): Promise<GateRun> {
  const ok = recorder.failures.length === 0;
  const auditLogId = await deps.audit({ ref, entryIds, ok, failures: recorder.failures, merkleRootHex: extra.merkleRootHex });
  return { ok, failures: recorder.failures, checks: recorder.checks, auditLogId, ...extra };
}

/** `veto` solo puede endurecer: se acumula como un fallo más, G0-G4 se evalúan igual y G5 no corre. */
export interface Gate { requestRelease(ref: MilestoneRef, rawIntent: unknown, veto?: GateFailure): Promise<GateRun> }

const ALL: GateId[] = ['G0', 'G1', 'G2', 'G3', 'G4', 'G5'];

async function payPhase(snapshot: GateSnapshot, used: ExecutionReceipt[], deps: GateDeps, recorder: Recorder): Promise<string | undefined> {
  let releaseTxHash: string | undefined;
  await recorder.phase('G5', async () => {
    try {
      releaseTxHash = await pay(snapshot, used, deps.payment, recorder.fail, deps.timeoutMs);
    } catch (error) {
      // Reserva, registro o consumo fallaron a medias: la reserva queda y el hito sigue bloqueado.
      recorder.fail('PAYMENT_UNCERTAIN', `G5 interrumpido: ${reason(error)}`);
    }
  });
  return releaseTxHash;
}

async function loadOrStop(deps: GateDeps, ref: MilestoneRef, cited: number[], recorder: Recorder): Promise<GateSnapshot | null> {
  try {
    const loaded = await withTimeout(deps.loadSnapshot(ref, cited), deps.timeoutMs, 'lectura de la compuerta');
    return { ...loaded, ref, citedEntryIds: cited };
  } catch (error) {
    recorder.fail('GATE_UNAVAILABLE', `no se pudo leer el estado: ${reason(error)}`);
    recorder.skip(...ALL);
    return null;
  }
}

async function run(deps: GateDeps, ref: MilestoneRef, rawIntent: unknown, veto?: GateFailure): Promise<GateRun> {
  const recorder = new Recorder();
  if (veto !== undefined) recorder.fail(veto.rule, veto.detail);
  const intent = checkReleaseIntent(rawIntent, ref);
  if (!intent.ok) {
    recorder.fail(intent.failure.rule, intent.failure.detail);
    recorder.skip(...ALL);
    return finish(deps, ref, [], recorder, {});
  }
  const cited = intent.intent.citedEntryIds;
  const snapshot = await loadOrStop(deps, ref, cited, recorder);
  if (snapshot === null) return finish(deps, ref, cited, recorder, {});
  const { used, anchor } = await evaluate(snapshot, deps, recorder);
  if (recorder.failures.length > 0) {
    recorder.skip('G5');
    return finish(deps, ref, cited, recorder, anchor);
  }
  return finish(deps, ref, cited, recorder, { ...anchor, releaseTxHash: await payPhase(snapshot, used, deps, recorder) });
}

/** Única forma de obtener la herramienta que mueve fondos: la capacidad de pago queda dentro de la compuerta. */
export function withGate(deps: GateDeps): Gate {
  return { requestRelease: (ref, rawIntent, veto) => run(deps, ref, rawIntent, veto) };
}
