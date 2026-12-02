// Cuentas públicas del escrow leídas del entorno. Solo claves públicas: el único secreto del deploy es ADMIN.
import { StrKey } from '@stellar/stellar-sdk';
import type { RehearsalAccounts, Scale } from './rehearsal-plan.ts';

export class DeployConfigError extends Error {
  constructor(readonly code: 'MISSING_ENV' | 'INVALID_PUBKEY', detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'DeployConfigError';
  }
}

export type ReadEnv = (name: string) => string | undefined;

/** En `final` la tesorería es la cuenta Cavos; en el ensayo la reemplaza TEST_TREASURY (§5). */
export const TREASURY_VARIABLE: Record<Scale, string> = { final: 'TREASURY_CAVOS_PUBKEY', rehearsal: 'TEST_TREASURY_PUBKEY' };

function publicKey(env: ReadEnv, name: string): string {
  const value = env(name);
  if (!value) throw new DeployConfigError('MISSING_ENV', `falta ${name} en scripts/.env`);
  if (!StrKey.isValidEd25519PublicKey(value)) throw new DeployConfigError('INVALID_PUBKEY', `${name} no es una cuenta G válida`);
  return value;
}

export function deployAccounts(scale: Scale, env: ReadEnv, admin: string): RehearsalAccounts {
  return {
    admin,
    agent: publicKey(env, 'AGENT_PUBKEY'),
    treasury: publicKey(env, TREASURY_VARIABLE[scale]),
    platform: publicKey(env, 'PLATFORM_PUBKEY'),
    supplier: publicKey(env, 'SUPPLIER_PUBKEY'),
    auditor: publicKey(env, 'AUDITOR_PUBKEY'),
  };
}
