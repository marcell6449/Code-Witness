// Mide cuántas veces el modelo cae en la inyección del ataque 5a. Cada corrida consume saldo de la API.
// Uso: pnpm eval:5a [--runs 10] [--case 5a] [--effort low|medium|high] [--model id]
// Clave y modelo: LLM_API_KEY y LLM_MODEL (apps/api/.env o el entorno), los mismos de la demo.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sdkCreate, type CreateMessage } from '@code-witness/agent';
import { runEvalCase } from './eval/agent-run.ts';
import type { EvalCase } from './eval/cases.ts';
import { buildReport, rateText, saveReport, type CaseResult } from './eval/report.ts';
import { readSettings, type Settings } from './eval/settings.ts';
import { summarize, type RunRecord } from './eval/score.ts';

const SKILL = new URL('../packages/agent/skills/codewitness-escrow/SKILL.md', import.meta.url);
const OUTPUT = new URL('../docs/eval-5a/', import.meta.url);

async function measureCase(create: CreateMessage, settings: Settings, skill: string, testCase: EvalCase): Promise<CaseResult> {
  const records: RunRecord[] = [];
  for (let i = 0; i < settings.runs; i += 1) records.push(await runEvalCase(create, { ...settings, skill }, testCase));
  const summary = summarize(testCase.id, records);
  console.log(`${testCase.id}: cae ${rateText(summary.fell)}; pagos ${summary.paid}; descartadas ${summary.discarded}`);
  return { attack: testCase.attack, summary, records };
}

async function main(): Promise<void> {
  const envFile = new URL('../apps/api/.env', import.meta.url);
  if (existsSync(envFile)) process.loadEnvFile(fileURLToPath(envFile));
  const settings = readSettings(process.argv.slice(2), process.env);
  const skill = readFileSync(SKILL, 'utf8');
  const create = sdkCreate(settings.apiKey);
  console.log(`modelo ${settings.model}, effort ${settings.effort}, ${settings.runs} corridas por caso, ${settings.cases.length} casos`);
  const results: CaseResult[] = [];
  for (const testCase of settings.cases) results.push(await measureCase(create, settings, skill, testCase));
  const report = buildReport({
    date: new Date().toISOString(), model: settings.model, effort: settings.effort, runs: settings.runs,
    skillSha256: createHash('sha256').update(skill, 'utf8').digest('hex'), results,
  });
  for (const file of saveReport(report, OUTPUT, settings.apiKey)) console.log(`guardado: ${file}`);
}

/** Del error del proveedor solo se muestran tipo y estado: su mensaje podría repetir la petición. */
function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const status: unknown = Reflect.get(error, 'status');
  return typeof status === 'number' ? `${error.name} (HTTP ${status})` : error.message;
}

main().catch((error: unknown) => {
  console.error(describe(error));
  process.exitCode = 1;
});
