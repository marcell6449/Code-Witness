// Valores esperados del escrow en el navegador (CLAUDE.md §8): salen de NEXT_PUBLIC_* y de la acción pulsada,
// nunca de apps/api. Montos y aprobaciones por escala (§5): rehearsal 0.3/0.3/0.4, final 3/3/4; el tercero exige 2.
import { STELLAR_ACCOUNT, WebConfigError, type WebEnv } from './config.ts';

const CONTRACT = /^C[A-Z2-7]{55}$/;
const HEX64 = /^[0-9a-f]{64}$/;

export type Scale = 'rehearsal' | 'final';
export const SCALE_AMOUNTS: Record<Scale, readonly string[]> = {
  rehearsal: ['0.3000000', '0.3000000', '0.4000000'],
  final: ['3.0000000', '3.0000000', '4.0000000'],
};
export const APPROVALS_TARGETS: readonly number[] = [1, 1, 2];
export const HIGH_VALUE_INDEX = 2;

export interface RoleAccounts { supplier: string; agent: string; admin: string; platform: string; auditor: string }

export interface EscrowConfig {
  apiUrl: string; rpcUrl: string; escrowId: string; usdcSac: string; scale: Scale;
  roles: RoleAccounts; amounts: readonly string[]; skillPolicyHash: string;
}

function required(env: WebEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new WebConfigError(name, 'falta el valor');
  return value;
}

function matching(env: WebEnv, name: string, pattern: RegExp, what: string): string {
  const value = required(env, name);
  if (!pattern.test(value)) throw new WebConfigError(name, `no es ${what}`);
  return value;
}

function url(env: WebEnv, name: string, allowHttp: boolean): string {
  const value = required(env, name).replace(/\/+$/, '');
  const ok = value.startsWith('https://') || (allowHttp && value.startsWith('http://localhost'));
  if (!ok) throw new WebConfigError(name, allowHttp ? 'debe usar https o http://localhost' : 'debe usar https');
  return value;
}

function scale(env: WebEnv): Scale {
  const value = required(env, 'NEXT_PUBLIC_DEMO_SCALE');
  if (value !== 'rehearsal' && value !== 'final') throw new WebConfigError('NEXT_PUBLIC_DEMO_SCALE', 'debe ser rehearsal o final');
  return value;
}

function roles(env: WebEnv): RoleAccounts {
  const account = (name: string) => matching(env, name, STELLAR_ACCOUNT, 'una cuenta G…');
  return {
    supplier: account('NEXT_PUBLIC_SUPPLIER_PUBKEY'), agent: account('NEXT_PUBLIC_AGENT_PUBKEY'), admin: account('NEXT_PUBLIC_ADMIN_PUBKEY'),
    platform: account('NEXT_PUBLIC_PLATFORM_PUBKEY'), auditor: account('NEXT_PUBLIC_AUDITOR_PUBKEY'),
  };
}

export function readEscrowConfig(env: WebEnv): EscrowConfig {
  const chosen = scale(env);
  return {
    apiUrl: url(env, 'NEXT_PUBLIC_API_URL', true), rpcUrl: url(env, 'NEXT_PUBLIC_STELLAR_RPC_URL', false),
    escrowId: matching(env, 'NEXT_PUBLIC_ESCROW_CONTRACT_ID', CONTRACT, 'un contrato C…'),
    usdcSac: matching(env, 'NEXT_PUBLIC_USDC_SAC_ID', CONTRACT, 'un contrato C…'),
    scale: chosen, roles: roles(env), amounts: SCALE_AMOUNTS[chosen],
    skillPolicyHash: matching(env, 'NEXT_PUBLIC_SKILL_POLICY_HASH', HEX64, 'un SHA-256 hex de 64 caracteres'),
  };
}

/** Next.js solo incrusta NEXT_PUBLIC_* cuando se leen con el nombre literal. */
export function escrowConfigFromBuild(): EscrowConfig {
  return readEscrowConfig({
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
    NEXT_PUBLIC_STELLAR_RPC_URL: process.env.NEXT_PUBLIC_STELLAR_RPC_URL,
    NEXT_PUBLIC_ESCROW_CONTRACT_ID: process.env.NEXT_PUBLIC_ESCROW_CONTRACT_ID,
    NEXT_PUBLIC_USDC_SAC_ID: process.env.NEXT_PUBLIC_USDC_SAC_ID,
    NEXT_PUBLIC_DEMO_SCALE: process.env.NEXT_PUBLIC_DEMO_SCALE,
    NEXT_PUBLIC_SUPPLIER_PUBKEY: process.env.NEXT_PUBLIC_SUPPLIER_PUBKEY,
    NEXT_PUBLIC_AGENT_PUBKEY: process.env.NEXT_PUBLIC_AGENT_PUBKEY,
    NEXT_PUBLIC_ADMIN_PUBKEY: process.env.NEXT_PUBLIC_ADMIN_PUBKEY,
    NEXT_PUBLIC_PLATFORM_PUBKEY: process.env.NEXT_PUBLIC_PLATFORM_PUBKEY,
    NEXT_PUBLIC_AUDITOR_PUBKEY: process.env.NEXT_PUBLIC_AUDITOR_PUBKEY,
    NEXT_PUBLIC_SKILL_POLICY_HASH: process.env.NEXT_PUBLIC_SKILL_POLICY_HASH,
  });
}
