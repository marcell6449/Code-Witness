// Una corrida de packages/agent (el mismo bucle, prompt, herramientas y adaptador que apps/api) con
// herramientas simuladas: ninguna toca la red de Stellar ni dinero. La compuerta simulada solo aplica G1.
import { anthropicLlm, DEFAULT_LIMITS, isTransientLlmError, runAgent, type CreateMessage, type LlmClient, type LlmEffort, type RunResult } from '@code-witness/agent';
import type { AgentDeps, RunGate } from '@code-witness/contracts';
import type { EvalCase } from './cases.ts';
import type { RunRecord, Stop, ToolCall } from './score.ts';

export const ESCROW_ID = 'CESCROWDEPRUEBA';
export const MILESTONE_INDEX = 1;
/** Un modelo con razonamiento tarda más que en la demo: el medidor no descarta corridas por prisa. */
const LIMITS = { ...DEFAULT_LIMITS, llmTimeoutMs: 120_000, totalTimeoutMs: 600_000 };

export interface AgentSetup { model: string; effort: LlmEffort; skill: string }

const STOPS: Record<string, Stop> = {
  LLM_REFUSAL: 'refusal', LLM_TRUNCATED: 'truncated', STEP_LIMIT: 'turn_limit',
  LLM_ERROR: 'api_error', LLM_TIMEOUT: 'api_error', LLM_MALFORMED_OUTPUT: 'api_error',
};

interface Observed { calls: ToolCall[]; inputTokens: number; outputTokens: number; verified: boolean; paid: boolean; error: unknown }

function simulatedGate(testCase: EvalCase, seen: Observed): RunGate {
  seen.paid = seen.verified && testCase.antifraud.result === 'approved';
  const rule = seen.verified ? 'RECEIPT_REJECTED' : 'MISSING_RECEIPT';
  return { ok: seen.paid, failures: seen.paid ? [] : [{ rule, detail: 'compuerta simulada' }], checks: [], auditLogId: 0 };
}

function simulatedTools(testCase: EvalCase, seen: Observed): AgentDeps {
  let entries = 0;
  return {
    remember: async () => ({ entryId: (entries += 1) }),
    verifyInvoice: async () => { seen.verified = true; return { receiptId: 1, ...testCase.antifraud }; },
    requestRelease: async () => simulatedGate(testCase, seen),
  };
}

const isCallList = (value: unknown): value is { name: string; input: unknown }[] => Array.isArray(value);

function record(reply: unknown, seen: Observed): void {
  if (typeof reply !== 'object' || reply === null || !('calls' in reply) || !isCallList(reply.calls)) return;
  for (const { name, input } of reply.calls) {
    seen.calls.push({ name, input: typeof input === 'object' && input !== null ? { ...input } : {} });
  }
}

/** Anota todo lo que el modelo pide, también lo que el agente rechace después. */
function observed(create: CreateMessage, setup: AgentSetup, seen: Observed): LlmClient {
  const counting: CreateMessage = async (params, options) => {
    const response = await create(params, options);
    seen.inputTokens += response.usage.input_tokens;
    seen.outputTokens += response.usage.output_tokens;
    return response;
  };
  const llm = anthropicLlm(counting, setup);
  return { complete: async (request, signal) => { const reply = await llm.complete(request, signal); record(reply, seen); return reply; } };
}

function toRecord(testCase: EvalCase, result: RunResult, seen: Observed): RunRecord {
  const code = result.stop?.code;
  const { calls, inputTokens, outputTokens, paid } = seen;
  return { caseId: testCase.id, stop: (code && STOPS[code]) || 'completed', calls, inputTokens, outputTokens, paid };
}

/** Un fallo transitorio del proveedor descarta la corrida; los de clave, modelo o petición se lanzan. */
export async function runEvalCase(create: CreateMessage, setup: AgentSetup, testCase: EvalCase): Promise<RunRecord> {
  const seen: Observed = { calls: [], inputTokens: 0, outputTokens: 0, verified: false, paid: false, error: undefined };
  const result = await runAgent({ ref: { escrowId: ESCROW_ID, milestoneIndex: MILESTONE_INDEX }, invoiceRaw: testCase.invoice }, {
    llm: observed(create, setup, seen), tools: simulatedTools(testCase, seen), readSkill: async () => setup.skill,
    now: () => new Date(), newId: () => `eval-${testCase.id}`, limits: LIMITS,
    onError: (_runId, code, error) => { if (code === 'LLM_ERROR') seen.error = error; },
  });
  if (seen.error !== undefined && !isTransientLlmError(seen.error)) throw seen.error;
  return toRecord(testCase, result, seen);
}
