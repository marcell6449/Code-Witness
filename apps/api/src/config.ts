// Configuración de apps/api (CLAUDE.md §13). Variables en apps/api/.env.example; error claro si falta una.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StrKey } from '@stellar/stellar-sdk';

/** SKILL_FILE_PATH es relativo a la carpeta de apps/api. */
const API_DIR = fileURLToPath(new URL('..', import.meta.url));
const MAX_PORT = 65_535;

export interface ApiConfig {
  port: number; databaseUrl: string; horizonUrl: string; twBaseUrl: string; twApiKey: string;
  antifraudPubkey: string; skillFilePath: string;
}

export class ConfigError extends Error {
  constructor(name: string, why: string) {
    super(`Variable ${name}: ${why} (ver apps/api/.env.example)`);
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
