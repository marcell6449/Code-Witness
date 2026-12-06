// Estado de una corrida: eventos para la UI, reloj y tiempos límite, y memoria con el origen que fija el código.
import type { AgentDeps, RunEvent, RunGate, RunStop } from '@code-witness/contracts';
import type { MemoryKind, MemorySource, MilestoneRef } from '@code-witness/core';
import type { LlmClient } from './llm.ts';

export interface RunLimits {
  maxToolCalls: number; llmTimeoutMs: number; toolTimeoutMs: number;
  /** La liberación no se abandona por el tiempo total: abandonarla no detiene el pago, solo oculta su resultado. */
  releaseTimeoutMs: number; totalTimeoutMs: number;
}

export const DEFAULT_LIMITS: RunLimits = { maxToolCalls: 8, llmTimeoutMs: 60_000, toolTimeoutMs: 30_000, releaseTimeoutMs: 180_000, totalTimeoutMs: 150_000 };

export interface RunInput { ref: MilestoneRef; invoiceRaw: string }

export interface AgentRunDeps {
  llm: LlmClient;
  /** AgentDeps atadas al mismo hito que `RunInput.ref`: sin llaves ni SQL. */
  tools: AgentDeps;
  readSkill: () => Promise<string>;
  now: () => Date;
  /** Id de correlación de la corrida. */
  newId: () => string;
  limits: RunLimits;
  /** Detalle técnico para el log del servidor; nunca va a los eventos de la UI. */
  onError?: (runId: string, code: string, error: unknown) => void;
}

export interface RunResult { runId: string; events: RunEvent[]; gate: RunGate | null; stop: RunStop | null }

/** Fin de la corrida por una regla del agente. */
export class Stop extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

export class TimedOut extends Error {}

const MAX_EVENT_TEXT = 500;
export const clip = (text: string): string => (text.length > MAX_EVENT_TEXT ? `${text.slice(0, MAX_EVENT_TEXT)}…` : text);

async function raceTimeout<T>(start: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { controller.abort(); reject(new TimedOut(`sin respuesta en ${ms} ms`)); }, ms);
  });
  try {
    return await Promise.race([start(controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export class Session {
  readonly runId: string;
  readonly events: RunEvent[] = [];
  gate: RunGate | null = null;
  memoryFailed = false;
  private readonly deadline: number;

  constructor(readonly input: RunInput, readonly deps: AgentRunDeps) {
    this.runId = deps.newId();
    this.deadline = deps.now().getTime() + deps.limits.totalTimeoutMs;
  }

  emit(type: string, text: string): void {
    this.events.push({ at: this.deps.now().toISOString(), type, text: clip(text) });
  }

  report(code: string, error: unknown): void {
    this.deps.onError?.(this.runId, code, error);
  }

  /** Milisegundos que quedan de la corrida; sin margen no se empieza nada más. */
  remainingMs(): number {
    const left = this.deadline - this.deps.now().getTime();
    if (left <= 0) throw new Stop('RUN_TIMEOUT', 'se agotó el tiempo total de la corrida');
    return left;
  }

  /** Llamada acotada por su límite y por lo que queda de la corrida. */
  within<T>(limitMs: number, start: (signal: AbortSignal) => Promise<T>): Promise<T> {
    return raceTimeout(start, Math.min(limitMs, this.remainingMs()));
  }

  releaseWithin<T>(start: () => Promise<T>): Promise<T> {
    this.remainingMs();
    return raceTimeout(start, this.deps.limits.releaseTimeoutMs);
  }

  /** Escribe una memoria. Si falla, la corrida sigue pero la compuerta recibirá un veto: ya no se puede pagar. */
  async remember(kind: MemoryKind, source: MemorySource, payload: Record<string, unknown>): Promise<number | null> {
    this.remainingMs();
    try {
      const { entryId } = await this.within(this.deps.limits.toolTimeoutMs, () => this.deps.tools.remember(kind, source, { runId: this.runId, ...payload }));
      this.emit('memory', `memoria ${entryId} (${kind}, origen ${source})`);
      return entryId;
    } catch (error) {
      this.memoryFailed = true;
      this.report('MEMORY_WRITE_FAILED', error);
      this.emit('error', `MEMORY_WRITE_FAILED: no se escribió la memoria (${kind}, origen ${source})`);
      return null;
    }
  }
}
