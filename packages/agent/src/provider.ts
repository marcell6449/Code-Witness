// Qué adaptador usan apps/api y el medidor de 5a: el mismo selector para que se mida lo que se ejecuta.
// Con LLM_BASE_URL, el compatible con OpenAI; sin ella, el adaptador anterior, basado en SDK.
import { anthropicLlm, isRejectedSdkRequest, isTransientSdkError, sdkCreate, type CreateMessage, type LlmEffort } from './anthropic.ts';
import type { LlmClient } from './llm.ts';
import { LlmConnectionError, LlmHttpError, openAiLlm, type HttpFetch, type OpenAiSettings } from './openai.ts';

export interface ProviderSettings {
  model: string; apiKey: string; effort: LlmEffort; baseUrl?: string;
  /** Temperatura y semilla solo viajan por el adaptador compatible con OpenAI. */
  temperature?: number; seed?: number; onSeedUnsupported?: OpenAiSettings['onSeedUnsupported'];
}

export interface Transports { create?: CreateMessage; fetcher?: HttpFetch }

export function llmFor(settings: ProviderSettings, transports: Transports = {}): LlmClient {
  const { baseUrl, model, apiKey, temperature, seed, onSeedUnsupported } = settings;
  if (baseUrl === undefined) return anthropicLlm(transports.create ?? sdkCreate(apiKey), settings);
  return openAiLlm({ baseUrl, model, apiKey, temperature, seed, onSeedUnsupported }, transports.fetcher);
}

const TOO_MANY_REQUESTS = 429;
const SERVER_ERROR = 500;

/** Fallos del proveedor que pueden pasar solos; el resto (clave, modelo, petición) exige a una persona. */
export function isTransientLlmError(error: unknown): boolean {
  if (error instanceof LlmConnectionError) return true;
  if (error instanceof LlmHttpError) return error.status === TOO_MANY_REQUESTS || error.status >= SERVER_ERROR;
  return isTransientSdkError(error);
}

/** El proveedor entendió la clave y el modelo, pero rechazó el contenido de esta petición. */
export function isRequestRejection(error: unknown): boolean {
  if (error instanceof LlmHttpError) return error.status === 400 || error.status === 422;
  return isRejectedSdkRequest(error);
}
