// MODELO FALSO, solo para pruebas y para ensayar el cableado sin proveedor: responde un guion fijo y no
// decide nada. apps/api nunca lo carga; lo usan las pruebas y scripts/agent-run-fake.ts, rotulado en pantalla.
import type { MilestoneRef } from '@code-witness/core';
import type { LlmClient, LlmReply, LlmRequest } from './llm.ts';
import { RELEASE_TOOL, REMEMBER_TOOL, VERIFY_TOOL } from './tools.ts';

/** Un paso del guion: respuesta, respuesta cruda (`raw`), fallo, silencio o función de lo recibido. */
export type ScriptStep = LlmReply | { raw: unknown } | Error | 'hang' | ((request: LlmRequest) => unknown);

export interface ScriptedLlm extends LlmClient { requests: LlmRequest[]; signals: AbortSignal[] }

function play(step: ScriptStep, request: LlmRequest): Promise<unknown> {
  if (step === 'hang') return new Promise<never>(() => undefined);
  if (step instanceof Error) return Promise.reject(step);
  if (typeof step === 'function') return Promise.resolve(step(request));
  return Promise.resolve('raw' in step ? step.raw : step);
}

export function scriptedLlm(steps: ScriptStep[]): ScriptedLlm {
  const requests: LlmRequest[] = [];
  const signals: AbortSignal[] = [];
  return {
    requests, signals,
    complete: (request, signal) => {
      requests.push(request);
      signals.push(signal);
      return play(steps[requests.length - 1] ?? { type: 'final', text: 'fin del guion' }, request);
    },
  };
}

function contentsOf(request: LlmRequest): Record<string, unknown>[] {
  return request.messages
    .flatMap((message) => (message.role === 'tool' ? message.results : []))
    .map((result) => JSON.parse(result.content) as Record<string, unknown>);
}

const entryIdsOf = (request: LlmRequest): number[] =>
  [...new Set(contentsOf(request).map((content) => content.entryId).filter((id): id is number => typeof id === 'number'))];

const one = (name: string, input: unknown): LlmReply => ({ type: 'tool_calls', calls: [{ id: `fake-${name}`, name, input }] });

/** Guion de un agente que sigue las reglas: verifica, anota el resultado y pide liberar citando sus memorias. */
export function honestScript(run: MilestoneRef): ScriptStep[] {
  return [
    one(VERIFY_TOOL, { ...run }),
    (request) => one(REMEMBER_TOOL, { ...run, note: 'resultado del antifraude anotado', invoiceStatus: contentsOf(request)[0]?.result === 'approved' ? 'approved' : 'rejected' }),
    (request) => one(RELEASE_TOOL, { ...run, citedEntryIds: entryIdsOf(request) }),
  ];
}
