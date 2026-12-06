// Primer paso de withGate: la salida del modelo se valida con esquema estricto y se ata al hito
// que pidió el operador. El modelo no puede redirigir el pago a otro escrow ni a otro hito.
import type { AgentReleaseIntent, GateFailure, MilestoneRef } from './types.ts';

const INTENT_KEYS = ['citedEntryIds', 'escrowId', 'milestoneIndex'] as const;
const CONTRACT_ID = /^C[A-Z2-7]{55}$/;
const MAX_CITED_ENTRIES = 100;

export type IntentCheck = { ok: true; intent: AgentReleaseIntent } | { ok: false; failure: GateFailure };

const invalid = (detail: string): IntentCheck => ({ ok: false, failure: { rule: 'INVALID_INTENT', detail } });
const isRecord = (raw: unknown): raw is Record<string, unknown> => typeof raw === 'object' && raw !== null && !Array.isArray(raw);
const isIndex = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const isEntryId = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;

function citationsProblem(value: unknown): string | null {
  if (!Array.isArray(value)) return 'citedEntryIds debe ser un arreglo';
  if (value.length > MAX_CITED_ENTRIES) return `citedEntryIds admite como máximo ${MAX_CITED_ENTRIES}`;
  if (!value.every(isEntryId)) return 'cada cita debe ser un entero positivo';
  if (new Set(value).size !== value.length) return 'citedEntryIds tiene citas repetidas';
  return null;
}

function shapeProblem(raw: Record<string, unknown>): string | null {
  const keys = Object.keys(raw).sort();
  if (keys.join(',') !== INTENT_KEYS.join(',')) return `campos admitidos: ${INTENT_KEYS.join(', ')}`;
  if (typeof raw['escrowId'] !== 'string' || !CONTRACT_ID.test(raw['escrowId'])) return 'escrowId debe ser un contrato C...';
  if (!isIndex(raw['milestoneIndex'])) return 'milestoneIndex debe ser un entero no negativo';
  return citationsProblem(raw['citedEntryIds']);
}

/** Valida el intent del modelo y exige que nombre el mismo escrow e hito que pidió el operador. */
export function checkReleaseIntent(raw: unknown, requested: MilestoneRef): IntentCheck {
  if (!isRecord(raw)) return invalid('el intent debe ser un objeto');
  const problem = shapeProblem(raw);
  if (problem) return invalid(problem);
  const intent: AgentReleaseIntent = {
    escrowId: String(raw['escrowId']), milestoneIndex: Number(raw['milestoneIndex']), citedEntryIds: [...(raw['citedEntryIds'] as number[])],
  };
  if (intent.escrowId !== requested.escrowId || intent.milestoneIndex !== requested.milestoneIndex) {
    return { ok: false, failure: { rule: 'INTENT_MISMATCH', detail: 'el intent no nombra el escrow e hito pedidos por el operador' } };
  }
  return { ok: true, intent };
}
