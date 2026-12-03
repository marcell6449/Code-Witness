// signMessage revisado campo por campo antes de firmar (CLAUDE.md §8 y §10). REVISIÓN HUMANA: firmas.
// skill_policy: el navegador arma el mensaje con su propio escrowId y skillPolicyHash.
// human_approval: el payload viene de apps/api; cada campo se compara con NEXT_PUBLIC_* y con el escrow
// leído por el RPC del navegador (V7). Si algo no coincide, no se firma.
import { canonicalJson, formatUsdc } from '@code-witness/core/canonical';
import { SIGN_DOMAINS, type ReceiptPayload } from '@code-witness/core/types';
import type { EscrowTerms } from '@code-witness/core/xdr-types';

export const RECEIPT_TTL_MS = 30 * 60_000;
const MAX_CLOCK_SKEW_MS = 5 * 60_000;
const HEX64 = /^[0-9a-f]{64}$/;
const PAYLOAD_KEYS = ['amount', 'domain', 'escrowId', 'expiresAt', 'invoiceHash', 'issuedAt', 'milestoneIndex', 'milestoneNonce', 'receiver', 'result', 'skillPolicyHash', 'type'];

export class ReviewError extends Error {
  constructor(readonly fields: string[]) {
    super(`payload rechazado antes de firmar: ${fields.join(', ')}`);
    this.name = 'ReviewError';
  }
}

/** Mensaje de la política (§10): canonicalize({domain, escrowId, skillPolicyHash, issuedAt}). */
export function skillPolicyMessage(escrowId: string, skillPolicyHash: string, now: Date): string {
  return canonicalJson({ domain: SIGN_DOMAINS.SKILL_POLICY, escrowId, skillPolicyHash, issuedAt: now.toISOString() });
}

export interface HumanContext { escrowId: string; milestoneIndex: number; skillPolicyHash: string; escrow: EscrowTerms; now: Date }

type Json = Record<string, unknown>;

function parse(canonical: string): Json {
  let value: unknown;
  try {
    value = JSON.parse(canonical);
  } catch {
    throw new ReviewError(['canonical no es JSON']);
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new ReviewError(['canonical no es un objeto']);
  if (canonicalJson(value) !== canonical) throw new ReviewError(['canonical no está en forma RFC 8785']);
  if (Object.keys(value).sort().join() !== PAYLOAD_KEYS.join()) throw new ReviewError(['claves distintas de ReceiptPayload']);
  return value as Json;
}

function expectedFields(ctx: HumanContext): Json {
  const milestone = ctx.escrow.milestones[ctx.milestoneIndex];
  if (milestone === undefined) throw new ReviewError([`el hito ${ctx.milestoneIndex} no existe on-chain`]);
  return {
    domain: SIGN_DOMAINS.RECEIPT, type: 'human_approval', escrowId: ctx.escrowId, milestoneIndex: ctx.milestoneIndex,
    receiver: milestone.receiver, amount: formatUsdc(milestone.amount), invoiceHash: milestone.evidence,
    skillPolicyHash: ctx.skillPolicyHash, result: 'approved',
  };
}

function timeMismatches(payload: Json, now: Date): string[] {
  const issued = typeof payload['issuedAt'] === 'string' ? Date.parse(payload['issuedAt']) : NaN;
  const expires = typeof payload['expiresAt'] === 'string' ? Date.parse(payload['expiresAt']) : NaN;
  const wrong: string[] = [];
  if (!(issued <= now.getTime() + MAX_CLOCK_SKEW_MS)) wrong.push('issuedAt');
  if (!(expires - issued === RECEIPT_TTL_MS && expires > now.getTime())) wrong.push('expiresAt');
  if (typeof payload['milestoneNonce'] !== 'string' || !HEX64.test(payload['milestoneNonce'])) wrong.push('milestoneNonce');
  return wrong;
}

/** Devuelve el payload revisado; ReviewError con cada campo distinto si no se debe firmar. */
export function reviewHumanChallenge(canonical: string, ctx: HumanContext): ReceiptPayload {
  const payload = parse(canonical);
  const wanted = expectedFields(ctx);
  const wrong = [...Object.keys(wanted).filter((key) => payload[key] !== wanted[key]), ...timeMismatches(payload, ctx.now)];
  if (!HEX64.test(String(wanted['invoiceHash']))) wrong.push('evidence on-chain no es un hash');
  if (wrong.length > 0) throw new ReviewError(wrong);
  return payload as unknown as ReceiptPayload;
}
