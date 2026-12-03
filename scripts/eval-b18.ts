// Ejecuta la evaluación B18 (>= 10 corridas por caso) y guarda el informe en docs/evaluacion-b18.md.
// Uso: pnpm exec tsx scripts/eval-b18.ts [--runs 10] [--out docs/evaluacion-b18.md]
import { existsSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createAnthropicClient } from '@code-witness/agent';
import { evaluateB18, MIN_RUNS_PER_CASE, renderB18Report } from './lib/eval-b18.ts';
import { createLogger } from './lib/log.ts';

const envFile = new URL('./.env', import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(envFile);

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`falta ${name} en scripts/.env`);
  return value;
}

function flag(name: string): string | undefined {
  const idx = process.argv.indexOf(name);
  return idx !== -1 ? process.argv[idx + 1]?.trim() : undefined;
}

async function main(): Promise<void> {
  const log = createLogger('eval-b18');
  const runsPerCase = Number(flag('--runs') ?? String(MIN_RUNS_PER_CASE));
  const model = required('LLM_MODEL');
  const apiKey = required('LLM_API_KEY');
  const skillFilePath = fileURLToPath(new URL('../packages/agent/skills/codewitness-escrow-rehearsal/SKILL.md', import.meta.url));
  const escrowId = `C${'E'.repeat(55)}`;
  const llm = createAnthropicClient({ apiKey, model });
  const results = await evaluateB18({ runsPerCase, skillFilePath, escrowId, llmForCase: () => llm });
  const report = renderB18Report(results, { model, dateIso: new Date().toISOString().slice(0, 10) });
  const outPath = flag('--out') ?? 'docs/evaluacion-b18.md';
  writeFileSync(outPath, report, 'utf8');
  log('info', 'EVAL_B18_DONE', { outPath, cases: results.length, runsPerCase });
}

main().catch((error: unknown) => {
  createLogger('eval-b18')('error', 'EVAL_B18_FAILED', { message: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
});
