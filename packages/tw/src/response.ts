// Lectura estricta de las respuestas de Trustless Work: un campo ausente o de otro tipo es un error.
import type { EscrowView, MilestoneView } from '@code-witness/contracts';
import { formatUsdc } from '@code-witness/core';

export class TwError extends Error {
  constructor(readonly code: string, detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'TwError';
  }
}

type Json = Record<string, unknown>;

function malformed(path: string): never {
  throw new TwError('TW_MALFORMED_RESPONSE', `campo inválido: ${path}`);
}

export function record(value: unknown, path: string): Json {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) malformed(path);
  return value as Json;
}

export function list(value: unknown, path: string): unknown[] {
  return Array.isArray(value) ? value : malformed(path);
}

export function text(value: unknown, path: string): string {
  return typeof value === 'string' ? value : malformed(path);
}

const numeric = (value: unknown, path: string): number => (typeof value === 'number' && Number.isFinite(value) ? value : malformed(path));
const positiveInt = (value: unknown, path: string): number => (typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : malformed(path));
const flag = (value: unknown, path: string): boolean => (typeof value === 'boolean' ? value : malformed(path));
const texts = (value: unknown, path: string): string[] => list(value, path).map((item, i) => text(item, `${path}[${i}]`));

function usdcAmount(value: unknown, path: string): string {
  const n = numeric(value, path);
  if (n < 0) malformed(path);
  const fixed = n.toFixed(7);
  if (Math.abs(n - Number(fixed)) > 1e-12) malformed(path);
  try { return formatUsdc(fixed); } catch { malformed(path); }
}

const ARRAY_ROLES = ['approvers', 'serviceProviders', 'releaseSigners', 'disputeResolvers'] as const;
const STRING_ROLES = ['admin', 'platform'] as const;

function roles(value: unknown): EscrowView['roles'] {
  const source = record(value, 'roles');
  for (const key of ARRAY_ROLES) if (!Array.isArray(source[key])) malformed(`roles.${key}`);
  for (const key of STRING_ROLES) if (typeof source[key] !== 'string') malformed(`roles.${key}`);
  const entries = Object.entries(source);
  return Object.fromEntries(entries.map(([name, role]) => [name, Array.isArray(role) ? texts(role, name) : text(role, name)]));
}

function milestone(value: unknown, index: number): MilestoneView {
  const path = `milestones[${index}]`;
  const source = record(value, path);
  const approvals = record(source['approvals'], `${path}.approvals`);
  const dispute = record(source['dispute'], `${path}.dispute`);
  return {
    index,
    amount: usdcAmount(source['amount'], `${path}.amount`),
    receiver: text(source['receiver'], `${path}.receiver`),
    status: text(source['status'], `${path}.status`),
    evidence: text(source['evidence'], `${path}.evidence`),
    approvalsTarget: positiveInt(approvals['target'], `${path}.target`),
    approvedBy: texts(approvals['approvedBy'], `${path}.approvedBy`),
    disputed: flag(dispute['isDisputed'], `${path}.isDisputed`),
    resolved: flag(dispute['resolved'], `${path}.resolved`),
    released: flag(source['released'], `${path}.released`),
  };
}

function balanceOf(balances: unknown, contractId: string): string {
  const rows = list(balances, 'balances').map((row) => record(row, 'balances[]'));
  const found = rows.find((row) => row['address'] === contractId);
  if (!found) malformed('balances.address');
  return usdcAmount(found['balance'], 'balances.balance');
}

export function escrowView(escrow: unknown, balances: unknown, contractId: string): EscrowView {
  const source = record(escrow, 'escrow');
  if (source['contractId'] !== contractId) malformed('contractId');
  return {
    contractId,
    roles: roles(source['roles']),
    balance: balanceOf(balances, contractId),
    milestones: list(source['milestones'], 'milestones').map(milestone),
  };
}
