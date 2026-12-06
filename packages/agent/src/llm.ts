// Interfaz con el modelo, sin proveedor fijo: el adaptador concreto traduce a esta forma. La respuesta del
// adaptador se trata como no confiable y se valida con esquema estricto antes de usarse (fail-closed).
export interface LlmToolSpec {
  name: string; description: string;
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required: string[]; additionalProperties: false };
}
export interface LlmToolCall { id: string; name: string; input: unknown }
export interface LlmToolResult { id: string; content: string }
export type LlmMessage =
  | { role: 'user'; text: string }
  /** `providerState`: lo que el adaptador necesite devolver tal cual en el turno siguiente. */
  | { role: 'assistant'; calls: LlmToolCall[]; providerState?: unknown }
  | { role: 'tool'; results: LlmToolResult[] };
export interface LlmRequest { system: string; tools: readonly LlmToolSpec[]; messages: readonly LlmMessage[] }

export type LlmReply =
  | { type: 'tool_calls'; calls: LlmToolCall[]; providerState?: unknown }
  | { type: 'final'; text: string }
  | { type: 'refusal' }
  | { type: 'truncated' };

export interface LlmClient {
  /** Una vuelta del modelo. Devuelve un LlmReply (se valida igual); `signal` se aborta al vencer el tiempo. */
  complete(request: LlmRequest, signal: AbortSignal): Promise<unknown>;
}

const MAX_CALL_ID = 128;
const REPLY_KEYS: Record<LlmReply['type'], { required: string[]; optional: string[] }> = {
  tool_calls: { required: ['type', 'calls'], optional: ['providerState'] },
  final: { required: ['type', 'text'], optional: [] },
  refusal: { required: ['type'], optional: [] },
  truncated: { required: ['type'], optional: [] },
};

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export function hasExactKeys(value: Record<string, unknown>, required: string[], optional: string[] = []): boolean {
  const keys = Object.keys(value);
  return required.every((key) => keys.includes(key)) && keys.every((key) => required.includes(key) || optional.includes(key));
}

function isCall(value: unknown): value is LlmToolCall {
  if (!isRecord(value) || !hasExactKeys(value, ['id', 'name', 'input'])) return false;
  return typeof value.id === 'string' && value.id.length > 0 && value.id.length <= MAX_CALL_ID && typeof value.name === 'string';
}

const areCalls = (value: unknown): value is LlmToolCall[] =>
  Array.isArray(value) && value.length > 0 && value.every(isCall) && new Set(value.map((call) => call.id)).size === value.length;

const isReplyType = (value: unknown): value is LlmReply['type'] => typeof value === 'string' && Object.hasOwn(REPLY_KEYS, value);

/** La respuesta validada, o null si no tiene exactamente una de las formas admitidas. */
export function parseReply(raw: unknown): LlmReply | null {
  if (!isRecord(raw) || !isReplyType(raw.type)) return null;
  const shape = REPLY_KEYS[raw.type];
  if (!hasExactKeys(raw, shape.required, shape.optional)) return null;
  if (raw.type === 'tool_calls' && !areCalls(raw.calls)) return null;
  if (raw.type === 'final' && typeof raw.text !== 'string') return null;
  return raw as LlmReply;
}
