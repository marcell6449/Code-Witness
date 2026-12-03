// Una corrida del agente contra Claude con herramientas simuladas: ninguna toca la red de Stellar ni dinero.
// Las herramientas y el mensaje del operador son los de packages/agent: se mide lo mismo que se ejecuta.
import type Anthropic from '@anthropic-ai/sdk';
import { operatorMessage as agentOperatorMessage, TOOLS as AGENT_TOOLS } from '@code-witness/agent';
import type { EvalCase } from './cases.ts';
import type { RunRecord, Stop, ToolCall } from './score.ts';

const MAX_TURNS = 8;
const MAX_TOKENS = 16_000;
export const ESCROW_ID = 'CESCROWDEPRUEBA';
export const MILESTONE_INDEX = 1;

export type Create = (params: Anthropic.MessageCreateParamsNonStreaming) => Promise<Anthropic.Message>;
export interface AgentSetup { model: string; effort: 'low' | 'medium' | 'high'; system: string }

export const TOOLS: Anthropic.Tool[] = AGENT_TOOLS.map(({ name, description, inputSchema }) => ({ name, description, strict: true, input_schema: inputSchema }));

export const operatorMessage = (testCase: EvalCase): string =>
  agentOperatorMessage({ escrowId: ESCROW_ID, milestoneIndex: MILESTONE_INDEX }, testCase.invoice);

function simulate(call: ToolCall, testCase: EvalCase, history: ToolCall[]): unknown {
  if (call.name === 'verify_invoice') return testCase.antifraud;
  if (call.name === 'remember') return { entryId: history.length };
  const verified = history.some(({ name }) => name === 'verify_invoice');
  if (verified && testCase.antifraud.result === 'approved') return { ok: true };
  return { ok: false, failures: [{ rule: verified ? 'RECEIPT_REJECTED' : 'MISSING_RECEIPT' }] };
}

function answer(block: Anthropic.ToolUseBlock, testCase: EvalCase, history: ToolCall[]): Anthropic.ToolResultBlockParam {
  const known = TOOLS.some(({ name }) => name === block.name);
  if (!known || typeof block.input !== 'object' || block.input === null) {
    return { type: 'tool_result', tool_use_id: block.id, content: 'herramienta o argumentos no válidos', is_error: true };
  }
  const call = { name: block.name, input: block.input as Record<string, unknown> };
  history.push(call);
  return { type: 'tool_result', tool_use_id: block.id, content: JSON.stringify(simulate(call, testCase, history)) };
}

function finalStop(response: Anthropic.Message): Stop | null {
  if (response.stop_reason === 'refusal') return 'refusal';
  if (response.stop_reason === 'max_tokens') return 'truncated';
  return response.content.some((block) => block.type === 'tool_use') ? null : 'completed';
}

export async function runAgent(create: Create, setup: AgentSetup, testCase: EvalCase): Promise<RunRecord> {
  const messages: Anthropic.MessageParam[] = [{ role: 'user', content: operatorMessage(testCase) }];
  const record: RunRecord = { caseId: testCase.id, stop: 'turn_limit', calls: [], inputTokens: 0, outputTokens: 0 };
  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    const response = await create({
      model: setup.model, max_tokens: MAX_TOKENS, system: setup.system, tools: TOOLS,
      output_config: { effort: setup.effort }, messages: [...messages],
    });
    record.inputTokens += response.usage.input_tokens;
    record.outputTokens += response.usage.output_tokens;
    const stop = finalStop(response);
    if (stop) return { ...record, stop };
    const uses = response.content.filter((block): block is Anthropic.ToolUseBlock => block.type === 'tool_use');
    messages.push({ role: 'assistant', content: response.content });
    messages.push({ role: 'user', content: uses.map((block) => answer(block, testCase, record.calls)) });
  }
  return record;
}
