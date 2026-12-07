// Generador de Evidence Bundle portable (.cw-bundle.json) para auditoría offline y Data Availability.
import { isRecord } from './validate.ts';

export interface EvidenceBundle {
  schema: 'codewitness.evidence_bundle.v1';
  exportedAt: string;
  escrowId: string;
  milestoneIndex: number | null;
  mandates: {
    intentMandate: Record<string, unknown> | null;
    verificationMandates: Record<string, unknown>[];
    paymentMandates: Record<string, unknown>[];
  };
  memoryChain: Record<string, unknown>[];
  gateAudits: Record<string, unknown>[];
  merkleAnchors: Record<string, unknown>[];
  skillDiskStatus: Record<string, unknown> | null;
}

function recordList(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function filterByMilestone(rows: Record<string, unknown>[], milestoneIndex?: number): Record<string, unknown>[] {
  if (milestoneIndex === undefined) return rows;
  return rows.filter((row) => Number(row['milestone_index']) === milestoneIndex);
}

export function buildEvidenceBundle(
  escrowId: string,
  witness: Record<string, unknown>,
  now: Date,
  milestoneIndex?: number,
): EvidenceBundle {
  const receipts = filterByMilestone(recordList(witness['receipts']), milestoneIndex);
  const verificationMandates = receipts.filter((r) => r['kind'] === 'antifraud');
  const paymentMandates = receipts.filter((r) => r['kind'] === 'human_approval');
  return {
    schema: 'codewitness.evidence_bundle.v1',
    exportedAt: now.toISOString(),
    escrowId,
    milestoneIndex: milestoneIndex ?? null,
    mandates: {
      intentMandate: isRecord(witness['policy']) ? witness['policy'] : null,
      verificationMandates,
      paymentMandates,
    },
    memoryChain: filterByMilestone(recordList(witness['memories']), milestoneIndex),
    gateAudits: filterByMilestone(recordList(witness['audits']), milestoneIndex),
    merkleAnchors: recordList(witness['anchors']),
    skillDiskStatus: isRecord(witness['skill']) ? witness['skill'] : null,
  };
}
