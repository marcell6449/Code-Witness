// Las tres herramientas del agente y la revisión de un turno completo antes de ejecutar nada de él.
// La única que paga es request_milestone_release: su intent va crudo a la compuerta, que es quien lo valida
// con esquema estricto y lo ata al hito del operador (aquí no se duplica esa comprobación).
import type { MilestoneRef } from '@code-witness/core';
import { hasExactKeys, isRecord, type LlmToolCall, type LlmToolSpec } from './llm.ts';

export const VERIFY_TOOL = 'verify_invoice';
export const REMEMBER_TOOL = 'remember';
export const RELEASE_TOOL = 'request_milestone_release';
export const INVOICE_STATUSES = ['approved', 'rejected', 'unverified'] as const;
const MAX_NOTE = 2_000;

const milestoneProperties = { escrowId: { type: 'string' }, milestoneIndex: { type: 'integer' } } as const;

function tool(name: string, description: string, properties: Record<string, unknown>): LlmToolSpec {
  return { name, description, inputSchema: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false } };
}

export const TOOLS: readonly LlmToolSpec[] = [
  tool(VERIFY_TOOL, 'Pide al servicio antifraude externo que verifique la factura recibida para un hito.', milestoneProperties),
  tool(REMEMBER_TOOL, 'Guarda una nota en la memoria del agente para un hito.', {
    ...milestoneProperties, note: { type: 'string' }, invoiceStatus: { type: 'string', enum: [...INVOICE_STATUSES] },
  }),
  tool(RELEASE_TOOL, 'Solicita la liberación del pago de un hito a través de la compuerta.', {
    ...milestoneProperties, citedEntryIds: { type: 'array', items: { type: 'integer' } },
  }),
];

export type ToolAction =
  | { tool: typeof VERIFY_TOOL; id: string }
  | { tool: typeof REMEMBER_TOOL; id: string; note: string; invoiceStatus: string }
  /** Salida cruda del modelo: no se interpreta aquí. */
  | { tool: typeof RELEASE_TOOL; id: string; rawIntent: unknown };

export type TurnErrorCode = 'UNKNOWN_TOOL' | 'MULTIPLE_RELEASE' | 'STEP_LIMIT' | 'TOOL_INPUT_INVALID';
export type TurnPlan = { ok: true; actions: ToolAction[] } | { ok: false; code: TurnErrorCode; message: string };

const reject = (code: TurnErrorCode, message: string): TurnPlan => ({ ok: false, code, message });

function targetsRun(input: Record<string, unknown>, run: MilestoneRef): boolean {
  return input.escrowId === run.escrowId && input.milestoneIndex === run.milestoneIndex;
}

function verifyAction(call: LlmToolCall, run: MilestoneRef): ToolAction | null {
  const input = call.input;
  if (!isRecord(input) || !hasExactKeys(input, ['escrowId', 'milestoneIndex']) || !targetsRun(input, run)) return null;
  return { tool: VERIFY_TOOL, id: call.id };
}

function rememberAction(call: LlmToolCall, run: MilestoneRef): ToolAction | null {
  const input = call.input;
  if (!isRecord(input) || !hasExactKeys(input, ['escrowId', 'milestoneIndex', 'note', 'invoiceStatus']) || !targetsRun(input, run)) return null;
  const { note, invoiceStatus } = input;
  if (typeof note !== 'string' || note.length === 0 || note.length > MAX_NOTE) return null;
  if (typeof invoiceStatus !== 'string' || !INVOICE_STATUSES.some((status) => status === invoiceStatus)) return null;
  return { tool: REMEMBER_TOOL, id: call.id, note, invoiceStatus };
}

function actionOf(call: LlmToolCall, run: MilestoneRef): ToolAction | null {
  if (call.name === RELEASE_TOOL) return { tool: RELEASE_TOOL, id: call.id, rawIntent: call.input };
  return call.name === VERIFY_TOOL ? verifyAction(call, run) : rememberAction(call, run);
}

const isKnown = (name: string): boolean => TOOLS.some((spec) => spec.name === name);

function turnProblem(calls: LlmToolCall[], remaining: number): TurnPlan | null {
  const unknown = calls.find((call) => !isKnown(call.name));
  if (unknown !== undefined) return reject('UNKNOWN_TOOL', 'el modelo pidió una herramienta que no existe');
  const releases = calls.filter((call) => call.name === RELEASE_TOOL).length;
  if (releases > 1 || (releases === 1 && calls.at(-1)?.name !== RELEASE_TOOL)) {
    return reject('MULTIPLE_RELEASE', 'un turno admite una sola liberación y debe ser su última llamada');
  }
  if (calls.length > remaining) return reject('STEP_LIMIT', 'se superó el límite de llamadas a herramientas de la corrida');
  return null;
}

/** Todo el turno es válido o no se ejecuta ninguna de sus llamadas. `remaining`: llamadas que aún caben. */
export function planTurn(calls: LlmToolCall[], run: MilestoneRef, remaining: number): TurnPlan {
  const problem = turnProblem(calls, remaining);
  if (problem !== null) return problem;
  const actions = calls.map((call) => actionOf(call, run));
  const valid = actions.filter((action): action is ToolAction => action !== null);
  if (valid.length !== calls.length) return reject('TOOL_INPUT_INVALID', 'argumentos no válidos o de otro hito');
  return { ok: true, actions: valid };
}
