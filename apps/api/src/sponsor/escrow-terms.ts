// Convierte la respuesta cruda GET /escrow/multi-release/v2/{id} a EscrowTerms para xdr-guard.
import { formatUsdc, type EscrowMilestoneTerms, type EscrowRoles, type EscrowTerms } from '@code-witness/core';
import { SponsorError } from './sponsor.ts';

type Json = Record<string, unknown>;

function obj(value: unknown, path: string): Json {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new SponsorError('XDR_REJECTED', `${path} inválido`);
  return value as Json;
}

const str = (value: unknown, path: string): string => {
  if (typeof value !== 'string') throw new SponsorError('XDR_REJECTED', `${path} debe ser texto`);
  return value;
};

const num = (value: unknown, path: string): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new SponsorError('XDR_REJECTED', `${path} debe ser número`);
  return value;
};

const bool = (value: unknown, path: string): boolean => {
  if (typeof value !== 'boolean') throw new SponsorError('XDR_REJECTED', `${path} debe ser booleano`);
  return value;
};

function strList(value: unknown, path: string): string[] {
  if (!Array.isArray(value)) throw new SponsorError('XDR_REJECTED', `${path} debe ser lista`);
  return value.map((item, i) => str(item, `${path}[${i}]`));
}

function mapRoles(value: unknown): EscrowRoles {
  const r = obj(value, 'roles');
  return {
    admin: str(r['admin'], 'roles.admin'), platform: str(r['platform'], 'roles.platform'),
    approvers: strList(r['approvers'], 'roles.approvers'), serviceProviders: strList(r['serviceProviders'], 'roles.serviceProviders'),
    releaseSigners: strList(r['releaseSigners'], 'roles.releaseSigners'), disputeResolvers: strList(r['disputeResolvers'], 'roles.disputeResolvers'),
    observers: r['observers'] === undefined ? [] : strList(r['observers'], 'roles.observers'),
  };
}

function mapMilestone(value: unknown, i: number): EscrowMilestoneTerms {
  const path = `milestones[${i}]`;
  const m = obj(value, path);
  const app = obj(m['approvals'], `${path}.approvals`);
  const disp = obj(m['dispute'], `${path}.dispute`);
  return {
    amount: formatUsdc(num(m['amount'], `${path}.amount`)), receiver: str(m['receiver'], `${path}.receiver`),
    description: str(m['description'], `${path}.description`), status: str(m['status'], `${path}.status`),
    evidence: str(m['evidence'], `${path}.evidence`),
    approvals: { target: num(app['target'], `${path}.target`), approvalCount: num(app['approvalCount'], `${path}.count`), approvedBy: strList(app['approvedBy'], `${path}.approvedBy`) },
    dispute: { isDisputed: bool(disp['isDisputed'], `${path}.isDisputed`), reason: str(disp['reason'], `${path}.reason`), resolved: bool(disp['resolved'], `${path}.resolved`) },
    released: bool(m['released'], `${path}.released`),
  };
}

export function toEscrowTerms(raw: unknown): EscrowTerms {
  const root = obj(raw, 'escrow');
  const trust = obj(root['trustline'], 'trustline');
  const trustlineContract = typeof trust['contractId'] === 'string' ? trust['contractId'] : str(trust['address'], 'trustline.address');
  const list = root['milestones'];
  if (!Array.isArray(list)) throw new SponsorError('XDR_REJECTED', 'milestones debe ser lista');
  return {
    engagementId: str(root['engagementId'], 'engagementId'), title: str(root['title'], 'title'),
    description: str(root['description'], 'description'), platformFee: num(root['platformFee'], 'platformFee'),
    receiverMemo: typeof root['receiverMemo'] === 'number' ? root['receiverMemo'] : 0,
    trustlineContract, roles: mapRoles(root['roles']), milestones: list.map(mapMilestone),
  };
}
