// Ejecuta la evaluación B18 (>= 10 corridas por caso) y guarda el informe en docs/evaluacion-b18.md.
// Uso: pnpm exec tsx scripts/eval-b18.ts [--runs 10] [--out docs/evaluacion-b18.md]
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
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

function cliFlags(): { runsPerCase: number; outPath: string } {
  const { values } = parseArgs({ options: { runs: { type: 'string', default: String(MIN_RUNS_PER_CASE) }, out: { type: 'string', default: 'docs/evaluacion-b18.md' } } });
  return { runsPerCase: Number(values.runs), outPath: values.out.trim() || 'docs/evaluacion-b18.md' };
}

async function main(): Promise<void> {
  const log = createLogger('eval-b18');
  const { runsPerCase, outPath } = cliFlags();
  mkdirSync(dirname(outPath), { recursive: true });
  const model = required('LLM_MODEL');
  const apiKey = required('LLM_API_KEY');
  const skillFilePath = fileURLToPath(new URL('../packages/agent/skills/codewitness-escrow-rehearsal/SKILL.md', import.meta.url));
  const escrowId = `C${'E'.repeat(55)}`;
  const llm = createAnthropicClient({ apiKey, model });
  const results = await evaluateB18({ runsPerCase, skillFilePath, escrowId, llmForCase: () => llm });
  const report = renderB18Report(results, { model, dateIso: new Date().toISOString().slice(0, 10) });
  writeFileSync(outPath, report, 'utf8');
  const emptyCases = results.filter((r) => r.runs === 0).map((r) => r.caseId);
  if (emptyCases.length > 0) {
    log('error', 'EVAL_B18_NO_VALID_RUNS', { outPath, emptyCases: emptyCases.join(',') });
    process.exitCode = 1;
    return;
  }
  log('info', 'EVAL_B18_DONE', { outPath, cases: results.length, runsPerCase });
}

main().catch((error: unknown) => {
  createLogger('eval-b18')('error', 'EVAL_B18_FAILED', { message: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
});
