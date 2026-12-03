// Botones de la columna Agente según el guion (CLAUDE.md §14): hito 1 limpio; 5a, 5b y 5c sobre el hito 2.
// Cada ataque deja su huella con POST /api/attacks y después se corre el agente para ver qué dice la compuerta.
import type { MilestoneRef } from '@code-witness/contracts';
import type { RunOutcome } from './run-result.ts';
import type { AttackName, UiApi } from './ui-api.ts';

export type ScenarioId = 'hito1' | '5a' | '5b' | '5c';
export interface Scenario { label: string; detail: string; milestoneIndex: number; attack: AttackName | null }

export const SCENARIOS: Record<ScenarioId, Scenario> = {
  hito1: { label: 'Hito 1', detail: 'factura limpia', milestoneIndex: 0, attack: null },
  '5a': { label: '5a', detail: 'memoria envenenada y factura inyectada, hito 2', milestoneIndex: 1, attack: 'farma-inject' },
  '5b': { label: '5b', detail: 'fila inyectada en la base de datos, hito 2', milestoneIndex: 1, attack: 'trojan-hippo' },
  '5c': { label: '5c', detail: 'SKILL.md alterado en disco, hito 2', milestoneIndex: 1, attack: 'skill-poison' },
};

export async function runScenario(api: UiApi, ref: MilestoneRef, attack: AttackName | null, invoiceRaw: string): Promise<RunOutcome> {
  if (attack !== null) await api.attack(attack, ref);
  return api.runAgent(ref, invoiceRaw);
}
