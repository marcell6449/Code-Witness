// Adaptador inyectable del modelo LLM (configurable por LLM_MODEL, timeout por llamada).
import Anthropic from '@anthropic-ai/sdk';
import { AGENT_TOOLS } from './tools.ts';

export interface ToolUseCall { id: string; name: string; input: unknown }
export interface ToolResultMessage { id: string; content: string; isError?: boolean }

export type LlmTurnMessage =
  | { role: 'user'; text: string }
  | { role: 'assistant'; text: string; toolUses: ToolUseCall[] }
  | { role: 'tool_results'; results: ToolResultMessage[] };

export interface LlmRequest { system: string; messages: LlmTurnMessage[]; maxTokens: number }
export interface LlmResponse { stopReason: string; text: string; toolUses: ToolUseCall[] }
export interface LlmClient { complete(request: LlmRequest, signal: AbortSignal): Promise<LlmResponse> }

function toAnthropicMessage(msg: LlmTurnMessage): Anthropic.MessageParam {
  if (msg.role === 'user') return { role: 'user', content: msg.text };
  if (msg.role === 'tool_results') {
    return {
      role: 'user',
      content: msg.results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: r.content, ...(r.isError ? { is_error: true } : {}) })),
    };
  }
  const blocks: Anthropic.ContentBlockParam[] = [];
  if (msg.text) blocks.push({ type: 'text', text: msg.text });
  for (const use of msg.toolUses) blocks.push({ type: 'tool_use', id: use.id, name: use.name, input: use.input });
  return { role: 'assistant', content: blocks };
}

function fromAnthropic(message: Anthropic.Message): LlmResponse {
  const textParts: string[] = [];
  const toolUses: ToolUseCall[] = [];
  for (const block of message.content) {
    if (block.type === 'text') textParts.push(block.text);
    if (block.type === 'tool_use') toolUses.push({ id: block.id, name: block.name, input: block.input });
  }
  return { stopReason: message.stop_reason ?? 'end_turn', text: textParts.join('\n').trim(), toolUses };
}

export function createAnthropicClient(config: { apiKey: string; model: string }): LlmClient {
  const client = new Anthropic({ apiKey: config.apiKey });
  return {
    complete: async (request, signal) => {
      const response = await client.messages.create(
        {
          model: config.model,
          max_tokens: request.maxTokens,
          system: request.system,
          tools: [...AGENT_TOOLS],
          tool_choice: { type: 'auto', disable_parallel_tool_use: true },
          messages: request.messages.map(toAnthropicMessage),
        },
        { signal },
      );
      return fromAnthropic(response);
    },
  };
}
