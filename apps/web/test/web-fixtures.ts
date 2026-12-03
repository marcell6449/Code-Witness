// XDR reales de TW (packages/core/test/fixtures) y la configuración NEXT_PUBLIC_* que les corresponde.
import { readFileSync } from 'node:fs';
import type { EscrowTerms } from '@code-witness/core/xdr-types';
import { readEscrowConfig, type EscrowConfig } from '../src/lib/escrow-config.ts';

const DIR = new URL('../../../packages/core/test/fixtures/', import.meta.url);

export const readCoreFixture = (name: string): string => readFileSync(new URL(name, DIR), 'utf8').trim();

interface Recorded { contractId: string; treasury: string; agent: string; auditor: string; supplier: string; usdcSac: string; amount: string; escrow: EscrowTerms }
export const recorded = (): Recorded => JSON.parse(readCoreFixture('expected.json')) as Recorded;

/** Dentro de la vigencia de los XDR grabados (igual que packages/core/test/fixtures.ts). */
export const WITHIN_LIFETIME_SECONDS = 1_796_243_600;
export const HORIZON = 'https://horizon-testnet.stellar.org';

export function fixtureEnv(): Record<string, string> {
  const r = recorded();
  return {
    NEXT_PUBLIC_API_URL: 'http://localhost:4001', NEXT_PUBLIC_STELLAR_RPC_URL: 'https://soroban-testnet.stellar.org',
    NEXT_PUBLIC_ESCROW_CONTRACT_ID: r.contractId, NEXT_PUBLIC_USDC_SAC_ID: r.usdcSac, NEXT_PUBLIC_DEMO_SCALE: 'rehearsal',
    NEXT_PUBLIC_SUPPLIER_PUBKEY: r.supplier, NEXT_PUBLIC_AGENT_PUBKEY: r.agent, NEXT_PUBLIC_ADMIN_PUBKEY: r.escrow.roles.admin,
    NEXT_PUBLIC_PLATFORM_PUBKEY: r.escrow.roles.platform, NEXT_PUBLIC_AUDITOR_PUBKEY: r.auditor,
    NEXT_PUBLIC_SKILL_POLICY_HASH: 'c3'.repeat(32),
  };
}

export const fixtureConfig = (): EscrowConfig => readEscrowConfig(fixtureEnv());

/** En el fixture la tesorería es su propia clave de control. */
export const fixtureTreasury = () => ({ account: recorded().treasury, controlPubkey: recorded().treasury });
