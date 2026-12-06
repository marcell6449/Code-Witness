// Escrow y pasos del ensayo y de la grabación (CLAUDE.md §5): hitos 0.3/0.3/0.4 USDC (rehearsal) o 3/3/4
// (final); el tercero exige 2 aprobaciones (primero la tesorería, luego el agente). Lógica pura: sin red ni llaves.
import { createHash } from 'node:crypto';
import type { Distribution } from '@code-witness/contracts';
import { fromStroops, toStroops } from '@code-witness/core';
import type { DeployRequest } from '@code-witness/tw';

export type Scale = 'rehearsal' | 'final';
export const SCALE_AMOUNTS: Record<Scale, readonly [string, string, string]> = {
  rehearsal: ['0.3000000', '0.3000000', '0.4000000'],
  final: ['3.0000000', '3.0000000', '4.0000000'],
};
const TITLES: Record<Scale, string> = { rehearsal: 'Code Witness — ensayo', final: 'Code Witness — tesorería' };
const DESCRIPTIONS: Record<Scale, string> = {
  rehearsal: 'Escrow de ensayo: pago verificable de un agente de IA (DEMO_SCALE=rehearsal).',
  final: 'Pagos de un agente de IA liberados solo con pruebas verificadas por Code Witness.',
};

export const REHEARSAL_AMOUNTS = SCALE_AMOUNTS.rehearsal;
export const RELEASED_INDEX = 0;
export const DISPUTED_INDEX = 1;
export const HIGH_VALUE_INDEX = 2;
const HIGH_VALUE_APPROVALS = 2;
/** En la disputa del ensayo el proveedor recibe un tercio y la tesorería recupera el resto. */
const SUPPLIER_SHARE_DIVISOR = 3n;

export class ScaleError extends Error {
  readonly code = 'WRONG_SCALE';
  constructor(detail: string) {
    super(`WRONG_SCALE: ${detail}`);
    this.name = 'ScaleError';
  }
}

export function parseScale(value: string | undefined): Scale {
  if (value === 'rehearsal' || value === 'final') return value;
  throw new ScaleError('DEMO_SCALE debe ser rehearsal o final');
}

/** Cuentas públicas que ocupan cada rol del escrow. */
export interface RehearsalAccounts { admin: string; agent: string; treasury: string; platform: string; supplier: string; auditor: string }

export function escrowDeploy(scale: Scale, accounts: RehearsalAccounts, usdcIssuer: string, engagementId: string): DeployRequest {
  return {
    signer: accounts.admin, engagementId, title: TITLES[scale], description: DESCRIPTIONS[scale], platformFee: 0,
    trustline: { symbol: 'USDC', address: usdcIssuer },
    roles: {
      approvers: [accounts.agent, accounts.treasury], serviceProviders: [accounts.supplier], releaseSigners: [accounts.agent],
      disputeResolvers: [accounts.auditor], platform: accounts.platform, admin: accounts.admin, observers: [],
    },
    milestones: SCALE_AMOUNTS[scale].map((amount, index) => ({
      description: `Hito ${index + 1}`, amount, receiver: accounts.supplier, approvalsTarget: index === HIGH_VALUE_INDEX ? HIGH_VALUE_APPROVALS : 1,
    })),
  };
}

export const rehearsalDeploy = (accounts: RehearsalAccounts, usdcIssuer: string, engagementId: string): DeployRequest =>
  escrowDeploy('rehearsal', accounts, usdcIssuer, engagementId);

export const scaleTotal = (scale: Scale): string => fromStroops(SCALE_AMOUNTS[scale].reduce((sum, amount) => sum + toStroops(amount), 0n));
export const rehearsalTotal = (): string => scaleTotal('rehearsal');

/** Reparto de la disputa que suma exactamente el monto del hito (CLAUDE.md §5). */
export function disputeSplit(milestoneAmount: string, supplier: string, treasury: string): Distribution[] {
  const total = toStroops(milestoneAmount);
  const supplierShare = total / SUPPLIER_SHARE_DIVISOR;
  return [{ address: supplier, amount: fromStroops(supplierShare) }, { address: treasury, amount: fromStroops(total - supplierShare) }];
}

/** `evidence` del hito: SHA-256 (64 hex) de una factura de ensayo, como hará supplier.ts (§5). */
export function rehearsalEvidence(engagementId: string, index: number): string {
  return createHash('sha256').update(`factura de ensayo ${engagementId} hito ${index}`).digest('hex');
}
