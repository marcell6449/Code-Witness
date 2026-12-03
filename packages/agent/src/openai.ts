// Adaptador de LlmClient para APIs compatibles con Chat Completions de OpenAI (OpenAI, Ollama, Groq u otra).
// Formas verificadas el 3 dic 2026: developers.openai.com/api/reference/resources/chat,
// docs.ollama.com/api/openai-compatibility y console.groq.com/docs/{openai,api-reference,errors}.
// No se manda tool_choice (Ollama no lo admite), ni límite de tokens (el nombre difiere entre proveedores),
// ni `name` en los mensajes de herramienta (Groq responde 400).
import { isRecord, type LlmClient, type LlmMessage, type LlmReply, type LlmRequest, type LlmToolCall, type LlmToolSpec } from './llm.ts';

export interface HttpInit { method: 'POST'; headers: Record<string, string>; body: string; signal: AbortSignal; redirect: 'error' }
export type HttpFetch = (url: string, init: HttpInit) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface OpenAiSettings {
  baseUrl: string; model: string; apiKey: string; temperature?: number; seed?: number;
  /** El proveedor rechazó `seed`: la petición se repite sin ella. */
  onSeedUnsupported?: () => void;
}

/** Nunca lleva el mensaje del proveedor: puede repetir la clave o la petición. */
export class LlmHttpError extends Error {
  readonly name = 'LlmHttpError';

  constructor(readonly status: number) {
    super(`el proveedor del modelo respondió HTTP ${status}`);
  }
}

export class LlmConnectionError extends Error {
  readonly name = 'LlmConnectionError';

  constructor() {
    super('no se pudo conectar con el proveedor del modelo');
  }
}

export class LlmBaseUrlError extends Error {
  readonly code = 'LLM_BASE_URL_INVALID';
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** La dirección sin barra final. Sin credenciales, consulta ni fragmento; http solo en la propia máquina. */
export function parseBaseUrl(raw: string): string {
  if (!URL.canParse(raw.trim())) throw new LlmBaseUrlError('no es una dirección válida');
  const url = new URL(raw.trim());
  if (url.username || url.password || url.search || url.hash) throw new LlmBaseUrlError('no admite credenciales, consulta ni fragmento: la clave va en LLM_API_KEY');
  const local = url.protocol === 'http:' && LOOPBACK.has(url.hostname);
  if (url.protocol !== 'https:' && !local) throw new LlmBaseUrlError('debe ser https (http solo en la propia máquina)');
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
}

const functionTool = ({ name, description, inputSchema }: LlmToolSpec) => ({ type: 'function', function: { name, description, parameters: inputSchema } });

function chatMessages(message: LlmMessage): unknown[] {
  if (message.role === 'user') return [{ role: 'user', content: message.text }];
  if (message.role === 'tool') return message.results.map((result) => ({ role: 'tool', tool_call_id: result.id, content: result.content }));
  // providerState es el mensaje del asistente tal como llegó.
  return [message.providerState];
}

export function buildOpenAiBody(request: LlmRequest, settings: OpenAiSettings): Record<string, unknown> {
  const { model, temperature, seed } = settings;
  return {
    model, stream: false,
    messages: [{ role: 'system', content: request.system }, ...request.messages.flatMap(chatMessages)],
    tools: request.tools.map(functionTool),
    ...(temperature === undefined ? {} : { temperature }),
    ...(seed === undefined ? {} : { seed }),
  };
}

function parseArguments(text: string): { input: unknown } | null {
  try {
    return { input: JSON.parse(text) as unknown };
  } catch {
    return null; // el modelo no siempre genera JSON válido: la respuesta entera queda mal formada
  }
}

function toolCall(raw: unknown): LlmToolCall | null {
  if (!isRecord(raw) || raw.type !== 'function' || typeof raw.id !== 'string' || !isRecord(raw.function)) return null;
  const { name, arguments: args } = raw.function;
  if (typeof name !== 'string' || typeof args !== 'string') return null;
  const parsed = parseArguments(args);
  return parsed === null ? null : { id: raw.id, name, input: parsed.input };
}

function toolCallsReply(message: Record<string, unknown>, raw: unknown[]): LlmReply | null {
  const calls = raw.map(toolCall);
  const valid = calls.filter((item): item is LlmToolCall => item !== null);
  if (valid.length !== calls.length) return null;
  return { type: 'tool_calls', calls: valid, providerState: { role: 'assistant', content: message.content ?? null, tool_calls: raw } };
}

function messageReply(finish: unknown, message: Record<string, unknown>): LlmReply | null {
  if (finish === 'content_filter' || (typeof message.refusal === 'string' && message.refusal !== '')) return { type: 'refusal' };
  if (finish === 'length') return { type: 'truncated' };
  const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  if (calls.length > 0) return finish === 'tool_calls' || finish === 'stop' ? toolCallsReply(message, calls) : null;
  return finish === 'stop' && typeof message.content === 'string' ? { type: 'final', text: message.content } : null;
}

/** null: forma no admitida; el agente la trata como respuesta mal formada. */
function toReply(body: unknown): LlmReply | null {
  if (!isRecord(body) || !Array.isArray(body.choices)) return null;
  const choice: unknown = body.choices[0];
  if (!isRecord(choice) || !isRecord(choice.message)) return null;
  return messageReply(choice.finish_reason, choice.message);
}

type HttpAnswer = Awaited<ReturnType<HttpFetch>>;

async function post(fetcher: HttpFetch, settings: OpenAiSettings, body: unknown, signal: AbortSignal): Promise<HttpAnswer> {
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${settings.apiKey}` };
  try {
    return await fetcher(`${settings.baseUrl.replace(/\/+$/, '')}/chat/completions`, { method: 'POST', headers, body: JSON.stringify(body), signal, redirect: 'error' });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new LlmConnectionError();
  }
}

const bodyOf = (answer: HttpAnswer): Promise<unknown> => answer.json().catch(() => null);

const REJECTED_REQUEST = new Set([400, 422]);

async function rejectsSeed(answer: HttpAnswer): Promise<boolean> {
  if (!REJECTED_REQUEST.has(answer.status)) return false;
  const body = await bodyOf(answer);
  return isRecord(body) && isRecord(body.error) && typeof body.error.message === 'string' && /\bseed\b/i.test(body.error.message);
}

export function openAiLlm(settings: OpenAiSettings, fetcher: HttpFetch = fetch): LlmClient {
  let seed = settings.seed;
  const send = (request: LlmRequest, signal: AbortSignal) => post(fetcher, settings, buildOpenAiBody(request, { ...settings, seed }), signal);
  return {
    complete: async (request, signal) => {
      let answer = await send(request, signal);
      if (!answer.ok && seed !== undefined && (await rejectsSeed(answer))) {
        seed = undefined;
        settings.onSeedUnsupported?.();
        answer = await send(request, signal);
      }
      if (!answer.ok) throw new LlmHttpError(answer.status);
      return toReply(await bodyOf(answer));
    },
  };
}
