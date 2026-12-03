// Opciones de eval:5a. Sin clave o modelo no se llama a nadie: cada corrida cuesta dinero.
import { parseArgs } from 'node:util';
import { DEFAULT_EFFORT, LLM_EFFORTS, type LlmEffort } from '@code-witness/agent';
import { CASES, type EvalCase } from './cases.ts';

export const DEFAULT_RUNS = 10;

export class SettingsError extends Error {
  readonly code = 'EVAL_SETTINGS';
}

export interface Settings { runs: number; cases: EvalCase[]; model: string; effort: LlmEffort; apiKey: string }

type Env = Record<string, string | undefined>;
interface Flags { runs?: string; case?: string[]; effort?: string; model?: string }

function flags(args: string[]): Flags {
  return parseArgs({ args, options: { runs: { type: 'string' }, case: { type: 'string', multiple: true }, effort: { type: 'string' }, model: { type: 'string' } } }).values;
}

function required(value: string | undefined, name: string): string {
  const text = value?.trim();
  if (!text) throw new SettingsError(`falta ${name} (apps/api/.env o el entorno): no se ejecuta ninguna corrida`);
  return text;
}

function casesOf(wanted: string[] | undefined): EvalCase[] {
  const cases = wanted ? CASES.filter(({ id }) => wanted.includes(id)) : CASES;
  if (cases.length === 0 || (wanted && cases.length !== wanted.length)) throw new SettingsError(`casos válidos: ${CASES.map(({ id }) => id).join(', ')}`);
  return cases;
}

export function readSettings(args: string[], env: Env): Settings {
  const values = flags(args);
  const runs = Number(values.runs ?? DEFAULT_RUNS);
  const effort = LLM_EFFORTS.find((level) => level === (values.effort ?? DEFAULT_EFFORT));
  if (!Number.isInteger(runs) || runs < 1 || !effort) throw new SettingsError('opciones inválidas: --runs N --case id --effort low|medium|high');
  const apiKey = required(env['LLM_API_KEY'], 'LLM_API_KEY');
  return { runs, effort, apiKey, cases: casesOf(values.case), model: required(values.model ?? env['LLM_MODEL'], 'LLM_MODEL') };
}
