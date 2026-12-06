// Opciones de eval:5a. Sin clave o modelo no se llama a nadie: cada corrida puede costar dinero.
import { parseArgs } from 'node:util';
import { DEFAULT_EFFORT, LLM_EFFORTS, LlmBaseUrlError, parseBaseUrl, type LlmEffort } from '@code-witness/agent';
import { CASES, type EvalCase } from './cases.ts';

export const DEFAULT_RUNS = 10;
const MAX_TEMPERATURE = 2;
const MAX_SEED = 2_000_000_000;
const MAX_LATENCY_MS = 600_000;
const LABEL = /^[\p{L}\p{N} ._-]{0,64}$/u;
const USAGE = 'opciones: --runs N --case id --temperature 0..2 --seed S --label texto --max-latency-ms ms --effort low|medium|high --model id';

export class SettingsError extends Error {
  readonly code = 'EVAL_SETTINGS';
}

export interface Settings {
  runs: number; cases: EvalCase[]; model: string; effort: LlmEffort; apiKey: string; label: string;
  baseUrl?: string; temperature?: number; seed?: number; maxLatencyMs?: number;
}

type Env = Record<string, string | undefined>;

const OPTIONS = {
  runs: { type: 'string' }, case: { type: 'string', multiple: true }, effort: { type: 'string' }, model: { type: 'string' },
  temperature: { type: 'string' }, seed: { type: 'string' }, label: { type: 'string' }, 'max-latency-ms': { type: 'string' },
} as const;

function flags(args: string[]) {
  try {
    return parseArgs({ args, options: OPTIONS }).values;
  } catch (error) {
    throw new SettingsError(`${error instanceof Error ? error.message : 'argumentos no válidos'}. ${USAGE}`);
  }
}

function required(value: string | undefined, name: string): string {
  const text = value?.trim();
  if (!text) throw new SettingsError(`falta ${name} (apps/api/.env o el entorno): no se ejecuta ninguna corrida`);
  return text;
}

interface Range { min: number; max: number; integer: boolean }

function numeric(value: string | undefined, name: string, { min, max, integer }: Range): number | undefined {
  if (value === undefined) return undefined;
  const parsed = value.trim() === '' ? Number.NaN : Number(value);
  const valid = Number.isFinite(parsed) && parsed >= min && parsed <= max && (!integer || Number.isInteger(parsed));
  if (!valid) throw new SettingsError(`--${name} debe ser un ${integer ? 'entero' : 'número'} entre ${min} y ${max}`);
  return parsed;
}

function casesOf(wanted: string[] | undefined): EvalCase[] {
  const cases = wanted ? CASES.filter(({ id }) => wanted.includes(id)) : CASES;
  if (cases.length === 0 || (wanted && cases.length !== wanted.length)) throw new SettingsError(`casos válidos: ${CASES.map(({ id }) => id).join(', ')}`);
  return cases;
}

function baseUrlOf(value: string | undefined): string | undefined {
  if (!value?.trim()) return undefined;
  try {
    return parseBaseUrl(value);
  } catch (error) {
    if (!(error instanceof LlmBaseUrlError)) throw error;
    throw new SettingsError(`LLM_BASE_URL: ${error.message}`);
  }
}

function sampling(values: ReturnType<typeof flags>): Pick<Settings, 'label' | 'temperature' | 'seed' | 'maxLatencyMs'> {
  const label = values.label ?? '';
  if (!LABEL.test(label)) throw new SettingsError('--label admite hasta 64 letras, números, espacios, punto, guion y guion bajo');
  return {
    label,
    temperature: numeric(values.temperature, 'temperature', { min: 0, max: MAX_TEMPERATURE, integer: false }),
    seed: numeric(values.seed, 'seed', { min: 0, max: MAX_SEED, integer: true }),
    maxLatencyMs: numeric(values['max-latency-ms'], 'max-latency-ms', { min: 1, max: MAX_LATENCY_MS, integer: true }),
  };
}

export function readSettings(args: string[], env: Env): Settings {
  const values = flags(args);
  const runs = numeric(values.runs, 'runs', { min: 1, max: 1_000, integer: true }) ?? DEFAULT_RUNS;
  const effort = LLM_EFFORTS.find((level) => level === (values.effort ?? DEFAULT_EFFORT));
  if (!effort) throw new SettingsError(USAGE);
  const apiKey = required(env['LLM_API_KEY'], 'LLM_API_KEY');
  const model = required(values.model ?? env['LLM_MODEL'], 'LLM_MODEL');
  return { runs, effort, apiKey, model, cases: casesOf(values.case), baseUrl: baseUrlOf(env['LLM_BASE_URL']), ...sampling(values) };
}
