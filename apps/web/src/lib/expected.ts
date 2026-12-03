// XdrExpected del navegador (CLAUDE.md §8). El escrow se lee con el RPC propio del navegador y cada campo
// que decide el dinero (roles, montos, receptor, approvalsTarget, platform_fee, trustline) se compara con
// NEXT_PUBLIC_*. Título, descripción, engagementId y estado vienen de la cadena y no mueven fondos.
import { fromStroops, toStroops } from '@code-witness/core/canonical';
import type { EscrowTerms, XdrExpected } from '@code-witness/core/xdr-types';
import { APPROVALS_TARGETS, type EscrowConfig } from './escrow-config.ts';

/** Ventana de expiración de una autorización con credencial de dirección (~10 min). */
export const MAX_AUTH_LEDGERS = 120;

export class ExpectedError extends Error {
  constructor(readonly mismatches: string[]) {
    super(`el escrow on-chain no coincide con la configuración: ${mismatches.join('; ')}`);
    this.name = 'ExpectedError';
  }
}

export interface Treasury { account: string; controlPubkey: string }

const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

function roleMismatches(escrow: EscrowTerms, cfg: EscrowConfig, treasury: string): string[] {
  const r = escrow.roles;
  const wanted: [string, boolean][] = [
    ['approvers', same(r.approvers, [cfg.roles.agent, treasury])], ['serviceProviders', same(r.serviceProviders, [cfg.roles.supplier])],
    ['releaseSigners', same(r.releaseSigners, [cfg.roles.agent])], ['disputeResolvers', same(r.disputeResolvers, [cfg.roles.auditor])],
    ['platform', r.platform === cfg.roles.platform], ['admin', r.admin === cfg.roles.admin], ['observers', r.observers.length === 0],
  ];
  return wanted.filter(([, ok]) => !ok).map(([name]) => `roles.${name}`);
}

function milestoneMismatches(escrow: EscrowTerms, cfg: EscrowConfig): string[] {
  if (escrow.milestones.length !== cfg.amounts.length) return ['número de hitos'];
  return escrow.milestones.flatMap((m, i) => [
    ...(m.amount === cfg.amounts[i] ? [] : [`hito ${i}: monto`]),
    ...(m.receiver === cfg.roles.supplier ? [] : [`hito ${i}: receptor`]),
    ...(m.approvals.target === APPROVALS_TARGETS[i] ? [] : [`hito ${i}: approvalsTarget`]),
  ]);
}

/** Lanza ExpectedError con cada campo distinto; si no hay ninguno, el escrow on-chain es el configurado. */
export function checkEscrow(escrow: EscrowTerms, cfg: EscrowConfig, treasury: string): void {
  const mismatches = [
    ...roleMismatches(escrow, cfg, treasury), ...milestoneMismatches(escrow, cfg),
    ...(escrow.platformFee === 0 ? [] : ['platform_fee']), ...(escrow.trustlineContract === cfg.usdcSac ? [] : ['trustline']),
  ];
  if (mismatches.length > 0) throw new ExpectedError(mismatches);
}

export type Action = { action: 'fund' } | { action: 'approve'; milestoneIndex: number };

export interface ExpectedInput { escrow: EscrowTerms; cfg: EscrowConfig; treasury: Treasury; latestLedger: number; horizonUrl: string }

/** Esperados de la acción pulsada: fund = suma de los montos configurados; approve = hito del botón. */
export function buildExpected(action: Action, input: ExpectedInput): XdrExpected {
  checkEscrow(input.escrow, input.cfg, input.treasury.account);
  const base = {
    contractId: input.cfg.escrowId, treasury: input.treasury.account, controlPubkey: input.treasury.controlPubkey, usdcSac: input.cfg.usdcSac,
    escrow: input.escrow, rpcUrl: input.cfg.rpcUrl, horizonUrl: input.horizonUrl, maxAuthExpirationLedger: input.latestLedger + MAX_AUTH_LEDGERS,
  };
  if (action.action === 'approve') return { ...base, action: 'approve', milestoneIndex: action.milestoneIndex };
  return { ...base, action: 'fund', amount: sumAmounts(input.cfg.amounts) };
}

/** Suma exacta en stroops (sin flotantes) con 7 decimales. */
export const sumAmounts = (amounts: readonly string[]): string => fromStroops(amounts.reduce((sum, amount) => sum + toStroops(amount), 0n));
