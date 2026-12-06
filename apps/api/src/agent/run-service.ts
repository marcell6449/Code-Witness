// Una corrida del agente en apps/api: una a la vez por hito, AgentDeps nuevas atadas a lo que pidió el
// operador y anclaje al terminar (§9), acabe como acabe. El pago lo protege además la reserva de G5.
import { runAgent, type LlmClient, type RunLimits, type RunResult } from '@code-witness/agent';
import type { AgentDeps, ApiContract, CreateAgentDeps, RunAnchor } from '@code-witness/contracts';
import type { AnchorResult, MilestoneRef } from '@code-witness/core';
import type { FastifyBaseLogger } from 'fastify';
import { ApiError } from '../errors.ts';

export type AgentRun = ApiContract['POST /api/agent/run'];
type Log = Pick<FastifyBaseLogger, 'info' | 'error'>;
export interface RunContext { runId: string; log: Log }

export interface RunServiceDeps {
  /** null mientras no haya adaptador de modelo: la corrida se rechaza antes de escribir nada. */
  llm: LlmClient | null;
  createAgentDeps: CreateAgentDeps;
  readSkill: () => Promise<string>;
  anchorNow: () => Promise<AnchorResult>;
  now: () => Date;
  limits: RunLimits;
  anchorTimeoutMs: number;
}

export interface RunService { run(body: AgentRun['in'], context: RunContext): Promise<AgentRun['out']> }

const PENDING_NOTE = 'el lote pendiente se resuelve consultando su hash en el siguiente anclaje';

/** Candado en memoria por hito: hay un solo proceso de apps/api. */
function createLocks() {
  const held = new Set<string>();
  return (ref: MilestoneRef): (() => void) | null => {
    const key = `${ref.escrowId}:${ref.milestoneIndex}`;
    if (held.has(key)) return null;
    held.add(key);
    return () => { held.delete(key); };
  };
}

/** AgentDeps que recuerdan la liberación en curso: el hito no se suelta mientras pueda estar pagando. */
function tracked(tools: AgentDeps): { tools: AgentDeps; settled: () => Promise<unknown> } {
  let pending: Promise<unknown> = Promise.resolve();
  const requestRelease: AgentDeps['requestRelease'] = (rawIntent, veto) => {
    const running = tools.requestRelease(rawIntent, veto);
    pending = running.catch(() => undefined);
    return running;
  };
  return { tools: { ...tools, requestRelease }, settled: () => pending };
}

/** Anclaje de fin de corrida: su fallo es un estado propio y nunca cambia el resultado ni dispara pagos. */
async function anchorAfterRun(deps: RunServiceDeps, context: RunContext): Promise<RunAnchor> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<RunAnchor>((resolve) => {
    timer = setTimeout(() => resolve({ status: 'failed', code: 'ANCHOR_TIMEOUT', message: `el anclaje no respondió a tiempo: ${PENDING_NOTE}` }), deps.anchorTimeoutMs);
  });
  try {
    const result = await Promise.race([deps.anchorNow(), timeout]);
    if (result.status !== 'failed' || result.code !== 'ANCHOR_ERROR') return result;
    context.log.error({ runId: context.runId, detail: result.message }, 'anclaje de fin de corrida fallido');
  } catch (error) {
    context.log.error({ runId: context.runId, err: error }, 'anclaje de fin de corrida fallido');
  } finally {
    clearTimeout(timer);
  }
  return { status: 'failed', code: 'ANCHOR_ERROR', message: `no se pudo anclar (ver el log): ${PENDING_NOTE}` };
}

/** Del fallo del modelo solo se registra su tipo: el mensaje del proveedor puede traer la clave. */
function logFailure(context: RunContext, runId: string, code: string, error: unknown): void {
  const name = error instanceof Error ? error.name : typeof error;
  const detail = code.startsWith('LLM_') || !(error instanceof Error) ? undefined : error.message;
  context.log.error({ runId, code, errorName: name, detail }, 'fallo en la corrida del agente');
}

function agentRun(deps: RunServiceDeps, llm: LlmClient, tools: AgentDeps, body: AgentRun['in'], context: RunContext): Promise<RunResult> {
  const ref = { escrowId: body.escrowId, milestoneIndex: body.milestoneIndex };
  return runAgent({ ref, invoiceRaw: body.invoiceRaw }, {
    llm, tools, readSkill: deps.readSkill, now: deps.now, newId: () => context.runId, limits: deps.limits,
    onError: (runId, code, error) => logFailure(context, runId, code, error),
  });
}

function response(result: RunResult, anchor: RunAnchor, at: string): AgentRun['out'] {
  const text = anchor.status === 'failed' ? `anclaje ${anchor.code}: ${anchor.message}` : `anclaje ${anchor.status}`;
  const events = [...result.events, { at, type: 'anchor', text }];
  return { events, gate: result.gate, anchor, ...(result.stop === null ? {} : { stop: result.stop }) };
}

function logRun(context: RunContext, ref: MilestoneRef, out: AgentRun['out']): void {
  context.log.info({
    runId: context.runId, escrowId: ref.escrowId, milestoneIndex: ref.milestoneIndex, stop: out.stop?.code,
    gateOk: out.gate?.ok, rules: out.gate?.failures.map((failure) => failure.rule), releaseTxHash: out.gate?.releaseTxHash,
    auditLogId: out.gate?.auditLogId, anchor: out.anchor.status,
  }, 'corrida del agente terminada');
}

/** Corre y ancla. Si armar o ejecutar la corrida lanzara, se ancla igual antes de propagar el error. */
async function runAndAnchor(deps: RunServiceDeps, start: () => Promise<RunResult>, context: RunContext): Promise<AgentRun['out']> {
  let result: RunResult;
  try {
    result = await start();
  } catch (error) {
    await anchorAfterRun(deps, context);
    throw error;
  }
  return response(result, await anchorAfterRun(deps, context), deps.now().toISOString());
}

export function createRunService(deps: RunServiceDeps): RunService {
  const acquire = createLocks();
  return {
    run: async (body, context) => {
      const { llm } = deps;
      if (llm === null) throw new ApiError('LLM_ADAPTER_UNAVAILABLE', 'no hay adaptador de modelo configurado en apps/api');
      const free = acquire(body);
      if (free === null) throw new ApiError('RUN_IN_PROGRESS', 'ya hay una corrida en curso para ese hito');
      let settled: () => Promise<unknown> = () => Promise.resolve();
      const start = async (): Promise<RunResult> => {
        const run = tracked(deps.createAgentDeps({ escrowId: body.escrowId, milestoneIndex: body.milestoneIndex }));
        settled = run.settled;
        return agentRun(deps, llm, run.tools, body, context);
      };
      try {
        const out = await runAndAnchor(deps, start, context);
        logRun(context, body, out);
        return out;
      } finally {
        void settled().then(free);
      }
    },
  };
}
