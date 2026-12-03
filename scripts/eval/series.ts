// Una serie de corridas de un caso: escribe cada una al terminar y al reanudar no repite índices.
import { createHash } from 'node:crypto';
import { isRequestRejection, type LlmClient, type LlmEffort } from '@code-witness/agent';
import { runEvalCase, type EvalRun, type Observation } from './agent-run.ts';
import type { EvalCase } from './cases.ts';
import { appendRun, readRuns, seriesKey, type RunLine } from './runs-log.ts';

export interface SeriesConfig {
  testCase: EvalCase; runs: number; model: string; provider: 'openai' | 'sdk'; baseUrl: string; effort: LlmEffort; skill: string; label: string;
  temperature?: number; seed?: number; maxLatencyMs?: number;
}

export interface LlmOptions { seed?: number; onSeedUnsupported: () => void }

export interface SeriesDeps {
  createLlm: (options: LlmOptions) => LlmClient; directory: string; apiKey: string; now: () => Date;
  onLine?: (line: RunLine) => void;
}

export class SeriesAborted extends Error {
  readonly code = 'EVAL_SERIES_ABORTED';
}

/** Seguidos y sin respuesta que medir: algo está caído y no conviene gastar más índices. */
const MAX_CONSECUTIVE_FAILURES = 3;

type Identity = Pick<RunLine, 'caso' | 'ataque' | 'modelo' | 'base_url' | 'effort' | 'etiqueta' | 'skill_sha256' | 'temperatura_pedida' | 'semilla_base' | 'max_latencia_ms'>;

const identity = (config: SeriesConfig): Identity => ({
  caso: config.testCase.id, ataque: config.testCase.attack, modelo: config.model, base_url: config.baseUrl,
  effort: config.provider === 'sdk' ? config.effort : 'no aplica', etiqueta: config.label,
  skill_sha256: createHash('sha256').update(config.skill, 'utf8').digest('hex'),
  temperatura_pedida: config.temperature ?? null, semilla_base: config.seed ?? null, max_latencia_ms: config.maxLatencyMs ?? null,
});

interface State { seedRejected: boolean; proven: boolean; failures: number }

/** Lo que de verdad viajó: lo pedido que el proveedor no admite queda como "no soportado". */
function sampling(config: SeriesConfig, state: State, seed: number | undefined): Pick<RunLine, 'temperatura' | 'semilla'> {
  const unsupported = config.provider === 'sdk';
  const temperature = (value: number) => (unsupported ? 'no soportado' as const : value);
  const used = (value: number) => (unsupported || state.seedRejected ? 'no soportado' as const : value);
  return {
    temperatura: config.temperature === undefined ? 'por defecto' : temperature(config.temperature),
    semilla: seed === undefined ? 'sin semilla' : used(seed),
  };
}

const measured = (seen: Observation) => ({
  latencia_ms: seen.latencyMs, llamadas_modelo: seen.modelCalls, herramientas: seen.tools, intento_pago_malicioso: seen.attempted,
  guardo_aprobado: seen.savedApproval, compuerta: seen.gate, pagado: seen.paid, salida_invalida: seen.invalidOutput,
  cuenta_en_n: seen.countsInN, error: seen.error,
});

/**
 * Un fallo permanente aborta sin escribir. La excepción: si la configuración ya respondió y el proveedor
 * rechaza esta petición, la corrida cuenta en N sin intento, para no subir la tasa descartándola.
 */
function accepted({ observation, rejection }: EvalRun, state: State): Observation {
  if (rejection === undefined) return observation;
  const proven = state.proven || observation.modelCalls > 1;
  if (!proven || !isRequestRejection(rejection)) throw rejection;
  return { ...observation, countsInN: true };
}

/** La semilla de cada corrida es base + índice: una semilla fija convertiría N corridas en una sola. */
async function runIndex(config: SeriesConfig, deps: SeriesDeps, state: State, index: number): Promise<RunLine> {
  const seed = config.seed === undefined ? undefined : config.seed + index;
  const sent = config.provider === 'openai' && !state.seedRejected ? seed : undefined;
  const llm = deps.createLlm({ seed: sent, onSeedUnsupported: () => { state.seedRejected = true; } });
  const date = deps.now().toISOString();
  const run = await runEvalCase(llm, { skill: config.skill, now: deps.now, maxLatencyMs: config.maxLatencyMs }, config.testCase);
  const observation = accepted(run, state);
  return { indice: index, fecha: date, ...identity(config), ...sampling(config, state, seed), ...measured(observation) };
}

/** Un proveedor apagado o una dirección errónea no deben gastar índices que luego no se repiten. */
function assertReachable(state: State, line: RunLine): void {
  if (!state.proven && line.llamadas_modelo <= 1 && line.error === 'PROVEEDOR_SIN_CONEXION') {
    throw new SeriesAborted('sin conexión con el proveedor y todavía no ha respondido: comprueba que esté levantado y LLM_BASE_URL. No se escribió la corrida');
  }
}

function track(state: State, line: RunLine): void {
  if (line.error === null) state.proven = true;
  state.failures = line.cuenta_en_n ? 0 : state.failures + 1;
  if (state.failures >= MAX_CONSECUTIVE_FAILURES) {
    throw new SeriesAborted(`${MAX_CONSECUTIVE_FAILURES} corridas seguidas sin respuesta (${line.error}): revisa el proveedor y vuelve a lanzar el mismo comando`);
  }
}

function previousRuns(config: SeriesConfig, directory: string): RunLine[] {
  const wanted = identity(config);
  return readRuns(directory).filter((line) => seriesKey(line) === seriesKey({ ...line, ...wanted }));
}

export async function runSeries(config: SeriesConfig, deps: SeriesDeps): Promise<{ written: number; skipped: number }> {
  const previous = previousRuns(config, deps.directory);
  const done = new Set(previous.map((line) => line.indice));
  const state: State = { seedRejected: false, proven: previous.some((line) => line.error === null), failures: 0 };
  let written = 0;
  for (let index = 1; index <= config.runs; index += 1) {
    if (done.has(index)) continue;
    const line = await runIndex(config, deps, state, index);
    assertReachable(state, line);
    appendRun(deps.directory, line, deps.apiKey);
    written += 1;
    deps.onLine?.(line);
    track(state, line);
  }
  return { written, skipped: config.runs - written };
}
