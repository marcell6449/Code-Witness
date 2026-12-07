// Especificación y despacho de las 5 herramientas MCP (extra opcional sobre apps/api).
import { buildEvidenceBundle } from './bundle.ts';
import type { HttpClient } from './http.ts';
import { verifyMerkleAgainstHorizon } from './merkle-verify.ts';
import {
  assertExactKeys,
  isRecord,
  McpInputError,
  requireEscrowId,
  requireGlobalSeq,
  requireInvoiceRaw,
  requireMilestoneIndex,
} from './validate.ts';

export interface McpConfig {
  apiUrl: string;
  horizonUrl: string;
  anchorPubkey?: string;
}

export interface McpToolDef {
  name: string;
  description: string;
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required: string[]; additionalProperties: false };
}

export const MCP_TOOLS: readonly McpToolDef[] = [
  {
    name: 'inspect_escrow_witness',
    description: 'Lee el estado on-chain del escrow, la política SKILL.md activa, memoria encadenada, recibos, auditorías y anclas Merkle.',
    inputSchema: { type: 'object', properties: { escrowId: { type: 'string' } }, required: ['escrowId'], additionalProperties: false },
  },
  {
    name: 'run_protected_payment',
    description: 'Ejecuta el flujo del agente protegido por ActionGate G0–G5 para un hito y factura; nunca expone llaves privadas.',
    inputSchema: {
      type: 'object',
      properties: { escrowId: { type: 'string' }, milestoneIndex: { type: 'integer', minimum: 0, maximum: 4 }, invoiceRaw: { type: 'string' } },
      required: ['escrowId', 'milestoneIndex', 'invoiceRaw'],
      additionalProperties: false,
    },
  },
  {
    name: 'verify_merkle_proof',
    description: 'Verifica independientemente una prueba Merkle RFC 6962 de un globalSeq contra el MEMO_HASH real en Stellar Horizon.',
    inputSchema: {
      type: 'object',
      properties: { escrowId: { type: 'string' }, globalSeq: { type: 'integer', minimum: 1 } },
      required: ['escrowId', 'globalSeq'],
      additionalProperties: false,
    },
  },
  {
    name: 'export_evidence_bundle',
    description: 'Exporta un Evidence Bundle portable (codewitness.evidence_bundle.v1) con mandatos firmados, cadena de memoria y anclas Merkle.',
    inputSchema: {
      type: 'object',
      properties: { escrowId: { type: 'string' }, milestoneIndex: { type: 'integer', minimum: 0, maximum: 4 } },
      required: ['escrowId'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_security_posture',
    description: 'Resume la postura de seguridad viva del escrow: integridad de SKILL.md en disco, umbral de alto valor, anclas y decisiones G0–G5.',
    inputSchema: { type: 'object', properties: { escrowId: { type: 'string' } }, required: ['escrowId'], additionalProperties: false },
  },
];

function summarizePosture(escrowId: string, witness: Record<string, unknown>, demo: Record<string, unknown>): Record<string, unknown> {
  const skill = isRecord(witness['skill']) ? witness['skill'] : null;
  const audits = Array.isArray(witness['audits']) ? witness['audits'].filter(isRecord) : [];
  const anchors = Array.isArray(witness['anchors']) ? witness['anchors'].filter(isRecord) : [];
  return {
    escrowId,
    policyActive: isRecord(witness['policy']),
    policyMatchesDisk: skill?.['matchesPolicy'] ?? null,
    highValueThresholdUsdc: skill?.['highValueThreshold'] ?? null,
    confirmedAnchors: anchors.filter((a) => a['status'] === 'confirmed').length,
    approvedAudits: audits.filter((a) => a['result'] === 'approved').length,
    blockedAudits: audits.filter((a) => a['result'] === 'blocked').length,
    demoMode: demo['demoMode'] === true,
  };
}

async function runExportBundle(args: unknown, config: McpConfig, http: HttpClient, now: () => Date): Promise<unknown> {
  const input = assertExactKeys(args, ['escrowId'], ['milestoneIndex']);
  const escrowId = requireEscrowId(input['escrowId']);
  const milestone = input['milestoneIndex'] === undefined ? undefined : requireMilestoneIndex(input['milestoneIndex']);
  const witness = await http.getJson(`${config.apiUrl.replace(/\/+$/, '')}/api/witness/${escrowId}`);
  return buildEvidenceBundle(escrowId, witness, now(), milestone);
}

async function runPosture(args: unknown, config: McpConfig, http: HttpClient): Promise<unknown> {
  const input = assertExactKeys(args, ['escrowId']);
  const escrowId = requireEscrowId(input['escrowId']);
  const base = config.apiUrl.replace(/\/+$/, '');
  const [witness, demo] = await Promise.all([http.getJson(`${base}/api/witness/${escrowId}`), http.getJson(`${base}/api/demo`)]);
  return summarizePosture(escrowId, witness, demo);
}

export async function dispatchTool(name: string, args: unknown, config: McpConfig, http: HttpClient, now: () => Date): Promise<unknown> {
  const base = config.apiUrl.replace(/\/+$/, '');
  if (name === 'inspect_escrow_witness') {
    const escrowId = requireEscrowId(assertExactKeys(args, ['escrowId'])['escrowId']);
    return http.getJson(`${base}/api/witness/${escrowId}`);
  }
  if (name === 'run_protected_payment') {
    const input = assertExactKeys(args, ['escrowId', 'milestoneIndex', 'invoiceRaw']);
    return http.postJson(`${base}/api/agent/run`, {
      escrowId: requireEscrowId(input['escrowId']),
      milestoneIndex: requireMilestoneIndex(input['milestoneIndex']),
      invoiceRaw: requireInvoiceRaw(input['invoiceRaw']),
    });
  }
  if (name === 'verify_merkle_proof') {
    const input = assertExactKeys(args, ['escrowId', 'globalSeq']);
    return verifyMerkleAgainstHorizon({
      apiUrl: config.apiUrl, horizonUrl: config.horizonUrl, anchorPubkey: config.anchorPubkey,
      escrowId: requireEscrowId(input['escrowId']), globalSeq: requireGlobalSeq(input['globalSeq']),
    }, http);
  }
  if (name === 'export_evidence_bundle') return runExportBundle(args, config, http, now);
  if (name === 'get_security_posture') return runPosture(args, config, http);
  throw new McpInputError(`herramienta MCP desconocida: ${name}`);
}
