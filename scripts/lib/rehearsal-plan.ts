// Escrow y pasos del ensayo (CLAUDE.md §5): hitos 0.3/0.3/0.4 USDC; el tercero exige 2 aprobaciones
// (primero la tesorería de prueba, luego el agente). Lógica pura: sin red ni llaves.
import { createHash } from 'node:crypto';
import type { Distribution } from '@code-witness/contracts';
import { fromStroops, toStroops } from '@code-witness/core';
import type { DeployRequest } from '@code-witness/tw';

export const REHEARSAL_AMOUNTS = ['0.3000000', '0.3000000', '0.4000000'] as const;
export const RELEASED_INDEX = 0;
export const DISPUTED_INDEX = 1;
export const HIGH_VALUE_INDEX = 2;
const HIGH_VALUE_APPROVALS = 2;
/** En la disputa del ensayo el proveedor recibe un tercio y la tesorería recupera el resto. */
const SUPPLIER_SHARE_DIVISOR = 3n;

/** Cuentas públicas que ocupan cada rol del escrow. */
export interface RehearsalAccounts { admin: string; agent: string; treasury: string; platform: string; supplier: string; auditor: string }

export function rehearsalDeploy(accounts: RehearsalAccounts, usdcIssuer: string, engagementId: string): DeployRequest {
  return {
    signer: accounts.admin, engagementId, title: 'Code Witness — ensayo', platformFee: 0,
    description: 'Escrow de ensayo: pago verificable de un agente de IA (DEMO_SCALE=rehearsal).',
    trustline: { symbol: 'USDC', address: usdcIssuer },
    roles: {
      approvers: [accounts.agent, accounts.treasury], serviceProviders: [accounts.supplier], releaseSigners: [accounts.agent],
      disputeResolvers: [accounts.auditor], platform: accounts.platform, admin: accounts.admin, observers: [],
    },
    milestones: REHEARSAL_AMOUNTS.map((amount, index) => ({
      description: `Hito ${index + 1}`, amount, receiver: accounts.supplier, approvalsTarget: index === HIGH_VALUE_INDEX ? HIGH_VALUE_APPROVALS : 1,
    })),
  };
}

export const rehearsalTotal = (): string => fromStroops(REHEARSAL_AMOUNTS.reduce((sum, amount) => sum + toStroops(amount), 0n));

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
