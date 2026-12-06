// Decodificación estricta de la estructura del escrow de TW (get_escrow o 2.º argumento de fund_escrow) a
// EscrowTerms. Pura: corre en navegador (V5/V7 con valores esperados propios) y en apps/api (patrocinio).
// Una forma inesperada falla cerrado con EscrowTermsError.
import { StrKey, scValToNative, type xdr } from '@stellar/stellar-sdk';
import { fromStroops, toStroops } from './canonical.ts';
import type { EscrowMilestoneTerms, EscrowRoles, EscrowTerms } from './xdr-types.ts';

export class EscrowTermsError extends Error {
  readonly code = 'ESCROW_UNREADABLE';
  constructor(detail: string) {
    super(detail);
    this.name = 'EscrowTermsError';
  }
}

type Native = Record<string, unknown>;

const fail = (why: string): never => { throw new EscrowTermsError(why); };

function record(value: unknown, path: string): Native {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return fail(`${path} no es una estructura`);
  return value as Native;
}

function text(value: unknown, path: string): string {
  return typeof value === 'string' ? value : fail(`${path} no es texto`);
}

function u32(value: unknown, path: string): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : fail(`${path} no es u32`);
}

function flag(value: unknown, path: string): boolean {
  return typeof value === 'boolean' ? value : fail(`${path} no es booleano`);
}

function account(value: unknown, path: string): string {
  const key = text(value, path);
  return StrKey.isValidEd25519PublicKey(key) ? key : fail(`${path} no es una cuenta G…`);
}

function accounts(value: unknown, path: string): string[] {
  return Array.isArray(value) ? value.map((item, i) => account(item, `${path}[${i}]`)) : fail(`${path} no es una lista`);
}

function roles(value: unknown): EscrowRoles {
  const r = record(value, 'roles');
  return {
    admin: account(r.admin, 'roles.admin'), platform: account(r.platform, 'roles.platform'),
    approvers: accounts(r.approvers, 'roles.approvers'), serviceProviders: accounts(r.service_providers, 'roles.service_providers'),
    releaseSigners: accounts(r.release_signers, 'roles.release_signers'), disputeResolvers: accounts(r.dispute_resolvers, 'roles.dispute_resolvers'),
    observers: accounts(r.observers, 'roles.observers'),
  };
}

function stroops(value: unknown, path: string): string {
  return typeof value === 'bigint' && value >= 0n ? fromStroops(value) : fail(`${path} no es un monto i128`);
}

function milestone(value: unknown, i: number): EscrowMilestoneTerms {
  const m = record(value, `milestones[${i}]`);
  const approvals = record(m.approvals, `milestones[${i}].approvals`);
  const dispute = record(m.dispute, `milestones[${i}].dispute`);
  return {
    description: text(m.description, 'description'), amount: stroops(m.amount, 'amount'), receiver: account(m.receiver, 'receiver'),
    status: text(m.status, 'status'), evidence: text(m.evidence, 'evidence'),
    approvals: { target: u32(approvals.target, 'target'), approvalCount: u32(approvals.approval_count, 'approval_count'), approvedBy: accounts(approvals.approved_by, 'approved_by') },
    dispute: { isDisputed: flag(dispute.is_disputed, 'is_disputed'), reason: text(dispute.reason, 'reason'), resolved: flag(dispute.resolved, 'resolved') },
    released: flag(m.released, 'released'),
  };
}

function trustline(value: unknown): string {
  const address = text(record(value, 'trustline').address, 'trustline.address');
  return StrKey.isValidContract(address) ? address : fail('trustline.address no es un contrato C…');
}

export function decodeEscrowTerms(value: xdr.ScVal): EscrowTerms {
  let native: unknown;
  try {
    native = scValToNative(value);
  } catch (error) {
    return fail(`no se pudo decodificar: ${error instanceof Error ? error.message : String(error)}`);
  }
  const e = record(native, 'escrow');
  const milestones = Array.isArray(e.milestones) ? e.milestones.map(milestone) : fail('milestones no es una lista');
  return {
    engagementId: text(e.engagement_id, 'engagement_id'), title: text(e.title, 'title'), description: text(e.description, 'description'),
    platformFee: u32(e.platform_fee, 'platform_fee'), receiverMemo: u32(e.receiver_memo, 'receiver_memo'),
    trustlineContract: trustline(e.trustline), roles: roles(e.roles), milestones,
  };
}

/** El fondeo cubre exactamente todos los hitos. */
export function fundAmount(escrow: EscrowTerms): string {
  if (escrow.milestones.length === 0) fail('el escrow no tiene hitos');
  return fromStroops(escrow.milestones.reduce((sum, m) => sum + toStroops(m.amount), 0n));
}
