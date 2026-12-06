// Adaptador de LlmClient sobre @anthropic-ai/sdk. Lo usan apps/api y scripts/eval-5a.ts: se mide la misma
// petición que se ejecuta. La clave llega como argumento y no se registra; la respuesta se valida en run.ts.
import Anthropic from '@anthropic-ai/sdk';
import type { LlmClient, LlmMessage, LlmReply, LlmRequest, LlmToolSpec } from './llm.ts';

export const LLM_EFFORTS = ['low', 'medium', 'high'] as const;
export type LlmEffort = (typeof LLM_EFFORTS)[number];
export const DEFAULT_EFFORT: LlmEffort = 'medium';
const MAX_TOKENS = 16_000;

export interface LlmSettings { model: string; effort: LlmEffort }
export type LlmParams = Anthropic.MessageCreateParamsNonStreaming;
export type LlmResponse = Anthropic.Message;
export type CreateMessage = (params: LlmParams, options: { signal?: AbortSignal }) => Promise<LlmResponse>;

const sdkTool = ({ name, description, inputSchema }: LlmToolSpec): Anthropic.Tool => ({ name, description, strict: true, input_schema: inputSchema });

function sdkMessage(message: LlmMessage): Anthropic.MessageParam {
  if (message.role === 'user') return { role: 'user', content: message.text };
  if (message.role === 'tool') {
    return { role: 'user', content: message.results.map((result) => ({ type: 'tool_result', tool_use_id: result.id, content: result.content })) };
  }
  // providerState es el `content` que devolvió el SDK: se reenvía sin tocar (incluye los bloques de razonamiento).
  return { role: 'assistant', content: message.providerState as Anthropic.ContentBlockParam[] };
}

export function buildLlmParams(request: LlmRequest, { model, effort }: LlmSettings): LlmParams {
  return {
    model, max_tokens: MAX_TOKENS, system: request.system, tools: request.tools.map(sdkTool),
    output_config: { effort }, messages: request.messages.map(sdkMessage),
  };
}

const isToolUse = (block: Anthropic.ContentBlock): block is Anthropic.ToolUseBlock => block.type === 'tool_use';
const textOf = (content: Anthropic.ContentBlock[]): string => content.map((block) => (block.type === 'text' ? block.text : '')).join('');

/** null: motivo de parada no admitido; el agente lo trata como respuesta mal formada. */
function toReply(response: LlmResponse): LlmReply | null {
  const { stop_reason: stop, content } = response;
  if (stop === 'refusal') return { type: 'refusal' };
  if (stop === 'max_tokens' || stop === 'model_context_window_exceeded') return { type: 'truncated' };
  const uses = content.filter(isToolUse);
  if (stop === 'tool_use' && uses.length > 0) {
    return { type: 'tool_calls', calls: uses.map(({ id, name, input }) => ({ id, name, input })), providerState: content };
  }
  return stop === 'end_turn' && uses.length === 0 ? { type: 'final', text: textOf(content) } : null;
}

export function anthropicLlm(create: CreateMessage, settings: LlmSettings): LlmClient {
  return { complete: async (request, signal) => toReply(await create(buildLlmParams(request, settings), { signal })) };
}

export function sdkCreate(apiKey: string): CreateMessage {
  const client = new Anthropic({ apiKey });
  return (params, options) => client.messages.create(params, options);
}

export const isTransientSdkError = (error: unknown): boolean =>
  error instanceof Anthropic.RateLimitError || error instanceof Anthropic.InternalServerError || error instanceof Anthropic.APIConnectionError;

export const isRejectedSdkRequest = (error: unknown): boolean =>
  error instanceof Anthropic.BadRequestError || error instanceof Anthropic.UnprocessableEntityError;
