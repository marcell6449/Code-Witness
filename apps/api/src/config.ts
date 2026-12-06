// Configuración de apps/api (CLAUDE.md §13). Variables en apps/api/.env.example; error claro si falta una.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LlmBaseUrlError, parseBaseUrl } from '@code-witness/agent';
import { StrKey } from '@stellar/stellar-sdk';

/** SKILL_FILE_PATH es relativo a la carpeta de apps/api. */
const API_DIR = fileURLToPath(new URL('..', import.meta.url));
const MAX_PORT = 65_535;

export interface ApiConfig {
  port: number; databaseUrl: string; horizonUrl: string; twBaseUrl: string; twApiKey: string;
  antifraudPubkey: string; skillFilePath: string;
}

export class ConfigError extends Error {
  readonly code = 'CONFIG_INVALID';

  constructor(readonly variable: string, why: string) {
    super(`Variable ${variable}: ${why} (ver apps/api/.env.example)`);
    this.name = 'ConfigError';
  }
}

type Env = Record<string, string | undefined>;

function required(env: Env, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new ConfigError(name, 'falta o está vacía');
  return value;
}

function port(env: Env): number {
  const value = Number(required(env, 'PORT'));
  if (!Number.isInteger(value) || value < 1 || value > MAX_PORT) throw new ConfigError('PORT', 'no es un puerto válido');
  return value;
}

function publicKey(env: Env, name: string): string {
  const value = required(env, name);
  if (!StrKey.isValidEd25519PublicKey(value)) throw new ConfigError(name, 'no es una clave G… válida');
  return value;
}

const LLM_KEY = /^\S{1,512}$/;
const LLM_MODEL = /^[A-Za-z0-9._:/-]{1,128}$/;

/** La clave se pide con `apiKey()`: así no viaja al serializar, inspeccionar ni registrar la configuración. */
export interface LlmConfig { model: string; apiKey: () => string; baseUrl?: string }

function matching(env: Env, name: string, pattern: RegExp): string {
  const value = required(env, name);
  if (!pattern.test(value)) throw new ConfigError(name, 'tiene un formato no admitido');
  return value;
}

/** Opcional: sin ella el agente usa el adaptador anterior, basado en SDK. */
function llmBaseUrl(env: Env): string | undefined {
  const value = env['LLM_BASE_URL']?.trim();
  if (!value) return undefined;
  try {
    return parseBaseUrl(value);
  } catch (error) {
    if (!(error instanceof LlmBaseUrlError)) throw error;
    throw new ConfigError('LLM_BASE_URL', error.message);
  }
}

/** Variables del modelo (secretos que rellena la persona). Los errores nunca incluyen el valor. */
export function loadLlmConfig(env: Env): LlmConfig {
  const key = matching(env, 'LLM_API_KEY', LLM_KEY);
  return { model: matching(env, 'LLM_MODEL', LLM_MODEL), apiKey: () => key, baseUrl: llmBaseUrl(env) };
}

export function loadConfig(env: Env): ApiConfig {
  return {
    port: port(env),
    databaseUrl: required(env, 'DATABASE_URL'),
    horizonUrl: required(env, 'STELLAR_HORIZON_URL'),
    twBaseUrl: required(env, 'TW_BASE_URL'),
    twApiKey: required(env, 'TW_API_KEY'),
    antifraudPubkey: publicKey(env, 'ANTIFRAUD_PUBKEY'),
    skillFilePath: resolve(API_DIR, required(env, 'SKILL_FILE_PATH')),
  };
}
