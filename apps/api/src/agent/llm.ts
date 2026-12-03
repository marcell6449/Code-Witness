// Modelo del agente en apps/api: el adaptador de packages/agent con la clave y el modelo del .env.
// La clave solo viaja al SDK. REVISIÓN HUMANA: pagos (esta es la entrada del modelo a la compuerta).
import { anthropicLlm, DEFAULT_EFFORT, sdkCreate, type CreateMessage, type LlmClient } from '@code-witness/agent';
import type { LlmConfig } from '../config.ts';

export function createApiLlm(config: LlmConfig, create: CreateMessage = sdkCreate(config.apiKey())): LlmClient {
  return anthropicLlm(create, { model: config.model, effort: DEFAULT_EFFORT });
}
