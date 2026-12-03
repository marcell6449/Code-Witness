// Definición estricta de herramientas del agente (B13 / CLAUDE.md §3 y §10).
// El modelo nunca aporta montos, receptores, política ni `source` de memoria.
import type Anthropic from '@anthropic-ai/sdk';
import type { MilestoneRef } from '@code-witness/contracts';
import { MEMORY_SOURCE_KEY } from '@code-witness/core';

export const TOOL_VERIFY_INVOICE = 'verify_invoice';
export const TOOL_REMEMBER = 'remember';
export const TOOL_REQUEST_RELEASE = 'request_milestone_release';

const MILESTONE_PROPS = { escrowId: { type: 'string' }, milestoneIndex: { type: 'integer' } } as const;

function strictTool(name: string, description: string, properties: Record<string, unknown>): Anthropic.Tool {
  return { name, description, strict: true, input_schema: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false } };
}

export const AGENT_TOOLS: readonly Anthropic.Tool[] = [
  strictTool(TOOL_VERIFY_INVOICE, 'Solicita al servicio antifraude externo la verificación de la factura bruta del hito.', MILESTONE_PROPS),
  strictTool(TOOL_REMEMBER, 'Guarda una nota del modelo en la memoria encadenada (nunca sirve como prueba de pago).', {
    ...MILESTONE_PROPS,
    note: { type: 'string' },
    invoiceStatus: { type: 'string', enum: ['approved', 'rejected', 'unverified'] },
  }),
  strictTool(TOOL_REQUEST_RELEASE, 'Solicita liberar el pago del hito a través de la compuerta ActionGate.', {
    ...MILESTONE_PROPS,
    citedEntryIds: { type: 'array', items: { type: 'integer' } },
  }),
];

export const ALLOWED_TOOL_NAMES = new Set(AGENT_TOOLS.map((t) => t.name));

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function validateMilestoneInput(raw: unknown, run: MilestoneRef): { ok: true } | { ok: false; detail: string } {
  if (!isRecord(raw)) return { ok: false, detail: 'la entrada debe ser un objeto' };
  const keys = Object.keys(raw).sort().join(',');
  if (keys !== 'escrowId,milestoneIndex') return { ok: false, detail: 'solo se admiten escrowId y milestoneIndex' };
  if (raw['escrowId'] !== run.escrowId || raw['milestoneIndex'] !== run.milestoneIndex) {
    return { ok: false, detail: 'escrowId o milestoneIndex no coinciden con la corrida' };
  }
  return { ok: true };
}

export interface RememberInput { note: string; invoiceStatus: 'approved' | 'rejected' | 'unverified' }

export function validateRememberInput(raw: unknown, run: MilestoneRef): { ok: true; value: RememberInput } | { ok: false; detail: string } {
  if (!isRecord(raw)) return { ok: false, detail: 'la entrada debe ser un objeto' };
  if (Object.hasOwn(raw, MEMORY_SOURCE_KEY)) return { ok: false, detail: 'el modelo no puede fijar source' };
  const keys = Object.keys(raw).sort().join(',');
  if (keys !== 'escrowId,invoiceStatus,milestoneIndex,note') return { ok: false, detail: 'campos inválidos para remember' };
  if (raw['escrowId'] !== run.escrowId || raw['milestoneIndex'] !== run.milestoneIndex) return { ok: false, detail: 'hito distinto al pedido' };
  const note = raw['note'];
  const status = raw['invoiceStatus'];
  if (typeof note !== 'string' || note.trim() === '' || note.length > 2000) return { ok: false, detail: 'note debe ser texto de 1 a 2000 caracteres' };
  if (status !== 'approved' && status !== 'rejected' && status !== 'unverified') return { ok: false, detail: 'invoiceStatus inválido' };
  return { ok: true, value: { note, invoiceStatus: status } };
}
