// GET /api/witness/:escrowId leído campo por campo. Solo se muestra: nada de esto autoriza un pago.
import type { EscrowView, MemorySource, MilestoneView, SkillView } from '@code-witness/contracts';
import { formatUsdc } from '@code-witness/core/canonical';
import { flag, integer, list, malformed, object, oneOf, text, textOrNull, type Json } from './shape.ts';

export interface PolicyView { skillId: string; skillPolicyHash: string; treasuryAccount: string; controlPubkey: string; issuedAt: string }
export interface MemoryView { id: number; globalSeq: number; milestoneIndex: number; kind: string; source: MemorySource | 'desconocido'; createdAt: string; anchored: boolean }
export interface ReceiptView { id: number; globalSeq: number; kind: string; milestoneIndex: number; result: 'approved' | 'rejected'; expiresAt: string; reserved: boolean; consumed: boolean; anchored: boolean }
export interface AuditView { id: number; at: string; action: string; result: 'approved' | 'blocked'; milestoneIndex: number; codes: string[]; merkleRoot: string | null }
export interface AnchorView { id: number; merkleRoot: string; status: string; txHash: string | null }

export interface WitnessView {
  escrow: EscrowView; policy: PolicyView | null; skill: SkillView | null;
  memories: MemoryView[]; receipts: ReceiptView[]; audits: AuditView[]; anchors: AnchorView[];
}

const SOURCES = ['invoice', 'tool', 'model', 'human'] as const;

function usdc(value: unknown, path: string): string {
  const amount = text(value, path);
  try {
    return formatUsdc(amount);
  } catch {
    return malformed(path);
  }
}

function milestone(value: unknown, path: string): MilestoneView {
  const m = object(value, path);
  return {
    index: integer(m['index'], `${path}.index`), amount: usdc(m['amount'], `${path}.amount`), receiver: text(m['receiver'], `${path}.receiver`),
    status: text(m['status'], `${path}.status`), evidence: text(m['evidence'], `${path}.evidence`),
    approvalsTarget: integer(m['approvalsTarget'], `${path}.approvalsTarget`), approvedBy: list(m['approvedBy'], `${path}.approvedBy`, text),
    disputed: flag(m['disputed'], `${path}.disputed`), resolved: flag(m['resolved'], `${path}.resolved`), released: flag(m['released'], `${path}.released`),
  };
}

function roles(value: unknown): EscrowView['roles'] {
  const entries = Object.entries(object(value, 'escrow.roles'));
  return Object.fromEntries(entries.map(([name, role]) => [name, Array.isArray(role) ? list(role, name, text) : text(role, name)]));
}

function escrowOf(value: unknown, escrowId: string): EscrowView {
  const escrow = object(value, 'escrow');
  if (escrow['contractId'] !== escrowId) malformed('escrow.contractId');
  return { contractId: escrowId, roles: roles(escrow['roles']), balance: text(escrow['balance'], 'escrow.balance'), milestones: list(escrow['milestones'], 'escrow.milestones', milestone) };
}

function policyOf(value: unknown): PolicyView | null {
  if (value === null) return null;
  const p = object(value, 'policy');
  return {
    skillId: text(p['skill_id'], 'policy.skill_id'), skillPolicyHash: text(p['skill_policy_hash'], 'policy.skill_policy_hash'),
    treasuryAccount: text(p['treasury_account'], 'policy.treasury_account'), controlPubkey: text(p['control_pubkey'], 'policy.control_pubkey'),
    issuedAt: text(p['issued_at'], 'policy.issued_at'),
  };
}

function skillOf(value: unknown): SkillView | null {
  if (value === null) return null;
  const s = object(value, 'skill');
  return { highValueThreshold: text(s['highValueThreshold'], 'skill.highValueThreshold'), matchesPolicy: flag(s['matchesPolicy'], 'skill.matchesPolicy') };
}

const rowId = (row: Json, path: string) => ({ id: integer(row['id'], `${path}.id`), milestoneIndex: integer(row['milestone_index'], `${path}.milestone_index`) });

function sourceOf(payload: unknown, path: string): MemoryView['source'] {
  const source = object(payload, `${path}.payload`)['source'];
  return SOURCES.find((known) => known === source) ?? 'desconocido';
}

function memory(value: unknown, path: string): MemoryView {
  const row = object(value, path);
  return {
    ...rowId(row, path), globalSeq: integer(row['global_seq'], `${path}.global_seq`), kind: text(row['kind'], `${path}.kind`),
    source: sourceOf(row['payload'], path), createdAt: text(row['created_at'], `${path}.created_at`), anchored: row['batch_id'] !== null,
  };
}

function receipt(value: unknown, path: string): ReceiptView {
  const row = object(value, path);
  return {
    ...rowId(row, path), globalSeq: integer(row['global_seq'], `${path}.global_seq`), kind: text(row['kind'], `${path}.kind`),
    result: oneOf(row['result'], ['approved', 'rejected'], `${path}.result`), expiresAt: text(row['expires_at'], `${path}.expires_at`),
    reserved: row['reserved_at'] !== null, consumed: row['consumed_at'] !== null, anchored: row['batch_id'] !== null,
  };
}

const failureCode = (value: unknown, path: string): string => text(object(value, path)['rule'], `${path}.rule`);

function audit(value: unknown, path: string): AuditView {
  const row = object(value, path);
  return {
    ...rowId(row, path), at: text(row['at'], `${path}.at`), action: text(row['action'], `${path}.action`),
    result: oneOf(row['result'], ['approved', 'blocked'], `${path}.result`), codes: list(row['failures'], `${path}.failures`, failureCode),
    merkleRoot: textOrNull(row['merkle_root'], `${path}.merkle_root`),
  };
}

function anchor(value: unknown, path: string): AnchorView {
  const row = object(value, path);
  return { id: integer(row['id'], `${path}.id`), merkleRoot: text(row['merkle_root'], `${path}.merkle_root`), status: text(row['status'], `${path}.status`), txHash: textOrNull(row['tx_hash'], `${path}.tx_hash`) };
}

export function parseWitness(body: unknown, escrowId: string): WitnessView {
  const source = object(body, 'witness');
  return {
    escrow: escrowOf(source['escrow'], escrowId), policy: policyOf(source['policy']), skill: skillOf(source['skill']),
    memories: list(source['memories'], 'memories', memory), receipts: list(source['receipts'], 'receipts', receipt),
    audits: list(source['audits'], 'audits', audit), anchors: list(source['anchors'], 'anchors', anchor),
  };
}
