// Configuración de apps/antifraud (CLAUDE.md §13). La llave ANTIFRAUD solo vive en este proceso.
import { Keypair, StrKey } from '@stellar/stellar-sdk';

export interface AntifraudConfig { port: number; databaseUrl: string; twBaseUrl: string; twApiKey: string; signer: Keypair; riskList: Set<string> }

type Env = Record<string, string | undefined>;

function required(env: Env, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Variable ${name}: falta o está vacía (ver apps/antifraud/.env.example)`);
  return value;
}

function signer(env: Env): Keypair {
  const keypair = Keypair.fromSecret(required(env, 'ANTIFRAUD_SECRET_KEY'));
  if (keypair.publicKey() !== required(env, 'ANTIFRAUD_PUBKEY')) throw new Error('ANTIFRAUD_SECRET_KEY no corresponde a ANTIFRAUD_PUBKEY');
  return keypair;
}

/** RISK_LIST: cuentas G… separadas por comas (opcional). */
function riskList(env: Env): Set<string> {
  const entries = (env.RISK_LIST ?? '').split(',').map((item) => item.trim()).filter(Boolean);
  const invalid = entries.find((item) => !StrKey.isValidEd25519PublicKey(item));
  if (invalid !== undefined) throw new Error(`Variable RISK_LIST: ${invalid} no es una cuenta G… válida`);
  return new Set(entries);
}

export function loadConfig(env: Env): AntifraudConfig {
  const port = Number(required(env, 'PORT'));
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error('Variable PORT: no es un puerto válido');
  return {
    port, databaseUrl: required(env, 'DATABASE_URL'), twBaseUrl: required(env, 'TW_BASE_URL'),
    twApiKey: required(env, 'TW_API_KEY'), signer: signer(env), riskList: riskList(env),
  };
}
