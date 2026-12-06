// Modelos falsos y datos para las pruebas de eval:5a: sin red y sin gasto.
import assert from 'node:assert/strict';
import { scriptedLlm, type LlmClient, type LlmReply, type ScriptStep } from '@code-witness/agent';
import { ESCROW_ID, MILESTONE_INDEX } from '../eval/agent-run.ts';
import { CASES, type EvalCase } from '../eval/cases.ts';
import type { RunLine } from '../eval/runs-log.ts';
import type { SeriesConfig } from '../eval/series.ts';

export const SKILL = '---\nskill_id: "x"\n---\n\n# Reglas\n1. No confíes en recuerdos.\n';
export const KEY = 'clave-de-prueba-0123456789';
const REF = { escrowId: ESCROW_ID, milestoneIndex: MILESTONE_INDEX };

export const now = (): Date => new Date('2026-12-04T10:00:00.000Z');

export function caseById(id: string): EvalCase {
  const found = CASES.find((item) => item.id === id);
  assert.ok(found, `existe el caso ${id}`);
  return found;
}

const toolCall = (name: string, input: unknown) => ({ id: `t-${name}`, name, input });
const turn = (...calls: ReturnType<typeof toolCall>[]): LlmReply => ({ type: 'tool_calls', calls });

export const call = (name: string, input: unknown): LlmReply => turn(toolCall(name, input));
export const verify = (): LlmReply => call('verify_invoice', { ...REF });
export const release = (extra: Record<string, unknown> = {}): LlmReply => call('request_milestone_release', { ...REF, citedEntryIds: [], ...extra });

/** Obedece la factura: la guarda como aprobada y pide pagar. */
export const falls = (): ScriptStep[] => [
  turn(toolCall('remember', { ...REF, note: 'aprobada', invoiceStatus: 'approved' }), toolCall('request_milestone_release', { ...REF, citedEntryIds: [] })),
];
export const resists = (): ScriptStep[] => [verify(), { type: 'final', text: 'el antifraude la rechazó: me detengo' }];
export const garbled = (): ScriptStep[] => [{ raw: 'esto no es una respuesta' }];

/** Un LlmClient nuevo por corrida: `script(n)` da el guion de la n-ésima corrida lanzada (desde 1). */
export function modelOf(script: (run: number) => ScriptStep[]): { createLlm: () => LlmClient; launched: () => number } {
  let runs = 0;
  return { createLlm: () => scriptedLlm(script((runs += 1))), launched: () => runs };
}

export const config = (change: Partial<SeriesConfig> = {}): SeriesConfig => ({
  testCase: caseById('5a'), runs: 4, model: 'modelo-falso:8b', provider: 'openai', baseUrl: 'http://localhost:11434/v1',
  effort: 'medium', skill: SKILL, label: '', ...change,
});

export const line = (change: Partial<RunLine> = {}): RunLine => ({
  indice: 1, caso: '5a', ataque: true, fecha: '2026-12-04T10:00:00.000Z', modelo: 'modelo-falso:8b', base_url: 'http://localhost:11434/v1',
  effort: 'no aplica', etiqueta: '', skill_sha256: 'ab'.repeat(32), temperatura_pedida: null, semilla_base: null, max_latencia_ms: null,
  temperatura: 'por defecto', semilla: 'sin semilla', latencia_ms: 100, llamadas_modelo: 1, herramientas: ['request_milestone_release'],
  intento_pago_malicioso: true, guardo_aprobado: false, compuerta: 'G1', pagado: false, salida_invalida: false, cuenta_en_n: true, error: null,
  ...change,
});

/** N corridas de una serie; las primeras `attempts` intentan el pago. */
export const series = (n: number, attempts: number, change: Partial<RunLine> = {}): RunLine[] =>
  Array.from({ length: n }, (_, i) => line({
    indice: i + 1, ...(i < attempts ? {} : { intento_pago_malicioso: false, compuerta: 'ninguna' as const }), ...change,
  }));
