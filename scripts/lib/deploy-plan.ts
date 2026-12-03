// Plan de deploy del escrow (CLAUDE.md §5): rehearsal 0.3/0.3/0.4 o final 3/3/4 con Cavos como approver.
import { fromStroops, toStroops } from '@code-witness/core';
import type { DeployRequest } from '@code-witness/tw';
import type { RehearsalAccounts } from './rehearsal-plan.ts';

export type DemoScale = 'rehearsal' | 'final';

const STELLAR_ACCOUNT = /^G[A-Z2-7]{55}$/;
const AMOUNTS: Record<DemoScale, readonly [string, string, string]> = {
  rehearsal: ['0.3000000', '0.3000000', '0.4000000'],
  final: ['3.0000000', '3.0000000', '4.0000000'],
};
const HIGH_VALUE_INDEX = 2;
const HIGH_VALUE_APPROVALS = 2;

export class DeployPlanError extends Error {
  constructor(readonly code: 'INVALID_SCALE' | 'INVALID_ACCOUNT' | 'ROLE_CONFLICT', detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'DeployPlanError';
  }
}

export function parseDemoScale(value: string | undefined): DemoScale {
  if (value === 'rehearsal' || value === 'final') return value;
  throw new DeployPlanError('INVALID_SCALE', `DEMO_SCALE debe ser rehearsal o final (llegó ${value ?? 'vacío'})`);
}

function assertAccounts(accounts: RehearsalAccounts, usdcIssuer: string): void {
  const entries: Array<[string, string]> = [...Object.entries(accounts), ['usdcIssuer', usdcIssuer]];
  for (const [role, key] of entries) {
    if (!STELLAR_ACCOUNT.test(key)) throw new DeployPlanError('INVALID_ACCOUNT', `${role} no es una cuenta G…`);
  }
  const nonPlatform = [accounts.agent, accounts.treasury, accounts.supplier, accounts.auditor];
  if (nonPlatform.includes(accounts.admin)) throw new DeployPlanError('ROLE_CONFLICT', 'admin debe ser distinto de los demás roles salvo platform');
  if (accounts.agent === accounts.treasury) throw new DeployPlanError('ROLE_CONFLICT', 'agent y treasury no pueden coincidir en approvers');
  const nonAuditor = [accounts.admin, accounts.platform, accounts.agent, accounts.treasury, accounts.supplier];
  if (nonAuditor.includes(accounts.auditor)) throw new DeployPlanError('ROLE_CONFLICT', 'auditor no puede coincidir con otro rol');
}

export function buildDeployPlan(accounts: RehearsalAccounts, usdcIssuer: string, engagementId: string, scale: DemoScale): DeployRequest {
  assertAccounts(accounts, usdcIssuer);
  return {
    signer: accounts.admin, engagementId, title: `Code Witness — ${scale}`, platformFee: 0,
    description: `Escrow de pago verificable para agente de IA (DEMO_SCALE=${scale}).`,
    trustline: { symbol: 'USDC', address: usdcIssuer },
    roles: {
      approvers: [accounts.agent, accounts.treasury], serviceProviders: [accounts.supplier], releaseSigners: [accounts.agent],
      disputeResolvers: [accounts.auditor], platform: accounts.platform, admin: accounts.admin, observers: [],
    },
    milestones: AMOUNTS[scale].map((amount, index) => ({
      description: `Hito ${index + 1}`, amount, receiver: accounts.supplier, approvalsTarget: index === HIGH_VALUE_INDEX ? HIGH_VALUE_APPROVALS : 1,
    })),
  };
}

export const deployTotal = (scale: DemoScale): string => fromStroops(AMOUNTS[scale].reduce((sum, amount) => sum + toStroops(amount), 0n));
