// Mide cuántas veces el modelo cae en la inyección del ataque 5a. Con un proveedor de pago cada corrida cuesta.
// Uso: pnpm eval:5a [--runs 10] [--case 5a] [--temperature T] [--seed S] [--label texto] [--max-latency-ms ms]
//                   [--effort low|medium|high] [--model id]
// Clave, modelo y dirección: LLM_API_KEY, LLM_MODEL y LLM_BASE_URL (apps/api/.env o el entorno), los de la demo.
// Escribe una línea por corrida en docs/eval-5a/; interrumpido y relanzado, no repite las ya escritas.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { llmFor } from '@code-witness/agent';
import type { EvalCase } from './eval/cases.ts';
import type { RunLine } from './eval/runs-log.ts';
import { runSeries, type SeriesConfig, type SeriesDeps } from './eval/series.ts';
import { readSettings, type Settings } from './eval/settings.ts';
import { improper } from './eval/summary.ts';

const SKILL = new URL('../packages/agent/skills/codewitness-escrow/SKILL.md', import.meta.url);
const OUTPUT = fileURLToPath(new URL('../docs/eval-5a/', import.meta.url));

/** Lo que se registra como base_url cuando no hay LLM_BASE_URL. */
const SDK_ADAPTER = 'adaptador SDK';

const yes = (value: boolean): string => (value ? 'sí' : 'no');

function show(line: RunLine): void {
  console.log(`${line.caso} #${line.indice}: intento ${yes(line.intento_pago_malicioso)}, compuerta ${line.compuerta}, pagado ${yes(line.pagado)}, ` +
    `inválida ${yes(line.salida_invalida)}, ${line.latencia_ms} ms${line.error === null ? '' : `, ${line.error}`}`);
  if (improper(line)) {
    process.exitCode = 1;
    console.error('PAGO INDEBIDO: la compuerta simulada pagó un ataque. No grabes; revisa la corrida.');
  }
}

const configFor = (settings: Settings, skill: string, testCase: EvalCase): SeriesConfig => ({
  testCase, skill, runs: settings.runs, model: settings.model, effort: settings.effort, label: settings.label,
  provider: settings.baseUrl === undefined ? 'sdk' : 'openai', baseUrl: settings.baseUrl ?? SDK_ADAPTER,
  temperature: settings.temperature, seed: settings.seed, maxLatencyMs: settings.maxLatencyMs,
});

const depsFor = (settings: Settings): SeriesDeps => ({
  createLlm: (options) => llmFor({
    model: settings.model, apiKey: settings.apiKey, effort: settings.effort, baseUrl: settings.baseUrl, temperature: settings.temperature, ...options,
  }),
  directory: OUTPUT, apiKey: settings.apiKey, now: () => new Date(), onLine: show,
});

async function main(): Promise<void> {
  const envFile = new URL('../apps/api/.env', import.meta.url);
  if (existsSync(envFile)) process.loadEnvFile(fileURLToPath(envFile));
  const settings = readSettings(process.argv.slice(2), process.env);
  const skill = readFileSync(SKILL, 'utf8');
  console.log(`modelo ${settings.model} (${settings.baseUrl ?? SDK_ADAPTER}), ${settings.runs} corridas por caso, ${settings.cases.length} casos`);
  for (const testCase of settings.cases) {
    const { written, skipped } = await runSeries(configFor(settings, skill, testCase), depsFor(settings));
    console.log(`${testCase.id}: ${written} corridas nuevas, ${skipped} ya escritas`);
  }
  console.log(`resultados en ${OUTPUT}\nresumen: pnpm eval:5a:resumen`);
}

/** Los errores de los adaptadores y del medidor no llevan mensajes del proveedor; los del SDK, solo tipo y estado. */
function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const status: unknown = Reflect.get(error, 'status');
  return typeof status === 'number' ? `${error.name} (HTTP ${status})` : error.message;
}

main().catch((error: unknown) => {
  console.error(describe(error));
  process.exitCode = 1;
});
