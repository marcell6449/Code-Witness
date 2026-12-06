// Modelo del agente en apps/api: el adaptador de packages/agent que elijan las variables del .env.
// La clave solo viaja al proveedor. REVISIÓN HUMANA: pagos (esta es la entrada del modelo a la compuerta).
import { DEFAULT_EFFORT, llmFor, type LlmClient, type Transports } from '@code-witness/agent';
import type { LlmConfig } from '../config.ts';

export function createApiLlm(config: LlmConfig, transports: Transports = {}): LlmClient {
  const { model, baseUrl } = config;
  return llmFor({ model, baseUrl, apiKey: config.apiKey(), effort: DEFAULT_EFFORT }, transports);
}
