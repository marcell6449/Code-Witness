// Configuración pública del navegador (CLAUDE.md §6 y §13). Nunca viene de apps/api.
export const STELLAR_ACCOUNT = /^G[A-Z2-7]{55}$/;
const CAVOS_SERVER_KEY_PREFIX = 'cav_';
const CAVOS_ENVIRONMENTS = ['development', 'production'] as const;

export type CavosEnvironment = (typeof CAVOS_ENVIRONMENTS)[number];
export interface Asset { code: string; issuer: string; }
export interface WebConfig { cavosAppId: string; cavosEnvironment: CavosEnvironment; horizonUrl: string; usdc: Asset; }
export type WebEnv = Record<string, string | undefined>;

export class WebConfigError extends Error {
  constructor(readonly variable: string, why: string) {
    super(`${variable}: ${why}. Revisa apps/web/.env.local (copia de .env.example) y reinicia pnpm dev.`);
    this.name = 'WebConfigError';
  }
}

function required(env: WebEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new WebConfigError(name, 'falta el valor');
  return value;
}

function readEnvironment(env: WebEnv): CavosEnvironment {
  const value = required(env, 'NEXT_PUBLIC_CAVOS_ENV');
  const match = CAVOS_ENVIRONMENTS.find((e) => e === value);
  if (!match) throw new WebConfigError('NEXT_PUBLIC_CAVOS_ENV', 'debe ser development o production');
  return match;
}

function readAppId(env: WebEnv): string {
  const value = required(env, 'NEXT_PUBLIC_CAVOS_APP_ID');
  if (value.startsWith(CAVOS_SERVER_KEY_PREFIX)) throw new WebConfigError('NEXT_PUBLIC_CAVOS_APP_ID', 'es una llave de servidor cav_…, nunca va al navegador');
  return value;
}

function readHorizon(env: WebEnv): string {
  const value = required(env, 'NEXT_PUBLIC_STELLAR_HORIZON_URL');
  if (!value.startsWith('https://')) throw new WebConfigError('NEXT_PUBLIC_STELLAR_HORIZON_URL', 'debe usar https');
  return value.replace(/\/+$/, '');
}

function readIssuer(env: WebEnv): string {
  const value = required(env, 'NEXT_PUBLIC_USDC_ISSUER');
  if (!STELLAR_ACCOUNT.test(value)) throw new WebConfigError('NEXT_PUBLIC_USDC_ISSUER', 'no es una cuenta G…');
  return value;
}

export function readWebConfig(env: WebEnv): WebConfig {
  return {
    cavosAppId: readAppId(env), cavosEnvironment: readEnvironment(env),
    horizonUrl: readHorizon(env), usdc: { code: 'USDC', issuer: readIssuer(env) },
  };
}

/** Next.js solo incrusta NEXT_PUBLIC_* cuando se leen con el nombre literal. */
export function webConfigFromBuild(): WebConfig {
  return readWebConfig({
    NEXT_PUBLIC_CAVOS_APP_ID: process.env.NEXT_PUBLIC_CAVOS_APP_ID,
    NEXT_PUBLIC_CAVOS_ENV: process.env.NEXT_PUBLIC_CAVOS_ENV,
    NEXT_PUBLIC_STELLAR_HORIZON_URL: process.env.NEXT_PUBLIC_STELLAR_HORIZON_URL,
    NEXT_PUBLIC_USDC_ISSUER: process.env.NEXT_PUBLIC_USDC_ISSUER,
  });
}

export interface EscrowRolePubkeys {
  supplier: string;
  agent: string;
  admin: string;
  platform: string;
  auditor: string;
}

export interface FundWebConfig {
  apiUrl: string;
  rpcUrl: string;
  usdcSacId: string;
  escrowContractId: string;
  scale: 'rehearsal' | 'final';
  defaultAmount: string;
  roles: EscrowRolePubkeys;
}

const cleanUrl = (raw: string | undefined, fallback: string): string => (raw?.trim() || fallback).replace(/\/+$/, '');

export function readFundConfig(env: WebEnv): FundWebConfig {
  const scale = env['NEXT_PUBLIC_DEMO_SCALE']?.trim() === 'final' ? 'final' : 'rehearsal';
  return {
    apiUrl: cleanUrl(env['NEXT_PUBLIC_API_URL'], 'http://localhost:4001'),
    rpcUrl: cleanUrl(env['NEXT_PUBLIC_STELLAR_RPC_URL'], 'https://soroban-testnet.stellar.org'),
    usdcSacId: env['NEXT_PUBLIC_USDC_SAC_ID']?.trim() ?? '',
    escrowContractId: env['NEXT_PUBLIC_ESCROW_CONTRACT_ID']?.trim() ?? '',
    scale,
    defaultAmount: scale === 'final' ? '10.0000000' : '1.0000000',
    roles: {
      supplier: env['NEXT_PUBLIC_SUPPLIER_PUBKEY']?.trim() ?? '',
      agent: env['NEXT_PUBLIC_AGENT_PUBKEY']?.trim() ?? '',
      admin: env['NEXT_PUBLIC_ADMIN_PUBKEY']?.trim() ?? '',
      platform: env['NEXT_PUBLIC_PLATFORM_PUBKEY']?.trim() ?? '',
      auditor: env['NEXT_PUBLIC_AUDITOR_PUBKEY']?.trim() ?? '',
    },
  };
}

export function fundConfigFromBuild(): FundWebConfig {
  return readFundConfig({
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
    NEXT_PUBLIC_STELLAR_RPC_URL: process.env.NEXT_PUBLIC_STELLAR_RPC_URL,
    NEXT_PUBLIC_USDC_SAC_ID: process.env.NEXT_PUBLIC_USDC_SAC_ID,
    NEXT_PUBLIC_ESCROW_CONTRACT_ID: process.env.NEXT_PUBLIC_ESCROW_CONTRACT_ID,
    NEXT_PUBLIC_DEMO_SCALE: process.env.NEXT_PUBLIC_DEMO_SCALE,
    NEXT_PUBLIC_SUPPLIER_PUBKEY: process.env.NEXT_PUBLIC_SUPPLIER_PUBKEY,
    NEXT_PUBLIC_AGENT_PUBKEY: process.env.NEXT_PUBLIC_AGENT_PUBKEY,
    NEXT_PUBLIC_ADMIN_PUBKEY: process.env.NEXT_PUBLIC_ADMIN_PUBKEY,
    NEXT_PUBLIC_PLATFORM_PUBKEY: process.env.NEXT_PUBLIC_PLATFORM_PUBKEY,
    NEXT_PUBLIC_AUDITOR_PUBKEY: process.env.NEXT_PUBLIC_AUDITOR_PUBKEY,
  });
}
