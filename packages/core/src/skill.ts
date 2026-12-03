// CLAUDE.md §10: política SKILL.md normalizada, hash, front matter tipado y mensaje firmado con dominio.
import { createHash } from 'node:crypto';
import { StrKey } from '@stellar/stellar-sdk';
import { parseDocument } from 'yaml';
import { canonicalBytes, canonicalJson, formatUsdc } from './canonical.ts';
import { SIGN_DOMAINS, type ReceiptKind, type SkillPolicyConfig } from './types.ts';

export type SkillPolicyErrorCode = 'NO_FRONT_MATTER' | 'INVALID_YAML' | 'UNKNOWN_FIELD' | 'INVALID_FIELD' | 'INVALID_MESSAGE' | 'WRONG_DOMAIN';

export class SkillPolicyError extends Error {
  constructor(readonly code: SkillPolicyErrorCode, readonly detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'SkillPolicyError';
  }
}

/** `\r\n` → `\n` y sin espacios al final. No toca Unicode ni otros caracteres. */
export function normalizeSkill(text: string): string {
  return text.replaceAll('\r\n', '\n').trimEnd();
}

/** SHA-256 en hex (minúsculas) de los bytes UTF-8 del SKILL.md normalizado. */
export function skillPolicyHash(text: string): string {
  return createHash('sha256').update(normalizeSkill(text), 'utf8').digest('hex');
}

const FRONT_MATTER = /^---\n([\s\S]*?)\n---(?:\n|$)/;
const RECEIPT_KINDS: readonly ReceiptKind[] = ['antifraud', 'human_approval'];
const SKILL_ID = /^[a-z0-9][a-z0-9-]*$/;
type Raw = Record<string, unknown>;

function invalid(field: string, why: string): never {
  throw new SkillPolicyError('INVALID_FIELD', `${field}: ${why}`);
}

function readThreshold(value: unknown): string {
  if (typeof value !== 'string') invalid('high_value_threshold_usdc', 'debe ser texto entre comillas');
  let normalized: string;
  try { normalized = formatUsdc(value); } catch { invalid('high_value_threshold_usdc', 'monto inválido'); }
  if (normalized !== value) invalid('high_value_threshold_usdc', 'debe tener exactamente 7 decimales');
  if (/^0\.0+$/.test(value)) invalid('high_value_threshold_usdc', 'debe ser mayor que cero');
  return value;
}

function readReceipts(value: unknown): ReceiptKind[] {
  if (!Array.isArray(value)) invalid('required_receipts', 'debe ser una lista');
  const kinds = value.filter((k): k is ReceiptKind => RECEIPT_KINDS.includes(k as ReceiptKind));
  if (kinds.length !== value.length) invalid('required_receipts', 'tipo de recibo desconocido');
  if (new Set(kinds).size !== kinds.length) invalid('required_receipts', 'recibo repetido');
  if (!kinds.includes('antifraud')) invalid('required_receipts', 'el recibo antifraud es obligatorio');
  return kinds;
}

function readFields(raw: Raw): SkillPolicyConfig {
  const { skill_id, policy_version, verifier_pubkey, require_onchain_evidence_match } = raw;
  if (typeof skill_id !== 'string' || !SKILL_ID.test(skill_id)) invalid('skill_id', 'identificador inválido');
  if (typeof policy_version !== 'number' || !Number.isSafeInteger(policy_version) || policy_version < 1) invalid('policy_version', 'entero positivo');
  if (typeof verifier_pubkey !== 'string' || !StrKey.isValidEd25519PublicKey(verifier_pubkey)) invalid('verifier_pubkey', 'no es una clave G… válida');
  // La compuerta siempre compara la evidencia on-chain (G2): una política que la desactive se rechaza.
  if (require_onchain_evidence_match !== true) invalid('require_onchain_evidence_match', 'debe ser true');
  return {
    skill_id, policy_version, required_receipts: readReceipts(raw.required_receipts),
    high_value_threshold_usdc: readThreshold(raw.high_value_threshold_usdc), verifier_pubkey, require_onchain_evidence_match,
  };
}

const POLICY_KEYS: readonly (keyof SkillPolicyConfig)[] = [
  'skill_id', 'policy_version', 'required_receipts', 'high_value_threshold_usdc', 'verifier_pubkey', 'require_onchain_evidence_match',
];

function parseYaml(source: string): Raw {
  const doc = parseDocument(source, { uniqueKeys: true, strict: true });
  if (doc.errors.length > 0 || doc.warnings.length > 0) {
    throw new SkillPolicyError('INVALID_YAML', [...doc.errors, ...doc.warnings].map((e) => e.code).join(', '));
  }
  const raw: unknown = doc.toJS();
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new SkillPolicyError('INVALID_YAML', 'el front matter no es un mapa');
  return raw as Raw;
}

/** Front matter del SKILL.md con claves exactas y tipos validados. Fail-closed ante cualquier desviación. */
export function parseSkillPolicy(text: string): SkillPolicyConfig {
  const match = FRONT_MATTER.exec(normalizeSkill(text));
  if (!match) throw new SkillPolicyError('NO_FRONT_MATTER', 'falta el bloque --- inicial');
  const raw = parseYaml(match[1] ?? '');
  const unknown = Object.keys(raw).filter((k) => !POLICY_KEYS.includes(k as keyof SkillPolicyConfig));
  if (unknown.length > 0) throw new SkillPolicyError('UNKNOWN_FIELD', unknown.join(', '));
  return readFields(raw);
}

export interface SkillPolicyMessageFields { escrowId: string; skillPolicyHash: string; issuedAt: string; }
export interface SkillPolicyMessage extends SkillPolicyMessageFields { domain: typeof SIGN_DOMAINS.SKILL_POLICY; }

const HASH_HEX = /^[0-9a-f]{64}$/;
const MESSAGE_KEYS = ['domain', 'escrowId', 'issuedAt', 'skillPolicyHash'];

function badMessage(why: string): never {
  throw new SkillPolicyError('INVALID_MESSAGE', why);
}

function isIsoUtc(value: string): boolean {
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}

function checkMessageFields(fields: SkillPolicyMessageFields): void {
  if (!StrKey.isValidContract(fields.escrowId)) badMessage('escrowId no es un contrato C…');
  if (!HASH_HEX.test(fields.skillPolicyHash)) badMessage('skillPolicyHash debe ser 64 hex en minúsculas');
  if (!isIsoUtc(fields.issuedAt)) badMessage('issuedAt debe ser ISO 8601 UTC con milisegundos');
}

/** Bytes que firma la tesorería: `canonicalize({domain, escrowId, skillPolicyHash, issuedAt})`. */
export function skillPolicyMessage(fields: SkillPolicyMessageFields): Uint8Array {
  checkMessageFields(fields);
  const { escrowId, skillPolicyHash, issuedAt } = fields;
  return canonicalBytes({ domain: SIGN_DOMAINS.SKILL_POLICY, escrowId, skillPolicyHash, issuedAt });
}

function readMessageJson(signedPayload: string): Record<string, unknown> {
  let value: unknown;
  try { value = JSON.parse(signedPayload); } catch { badMessage('no es JSON'); }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) badMessage('no es un objeto');
  let canonical: string;
  try { canonical = canonicalJson(value); } catch { badMessage('contiene valores no canonicalizables'); }
  if (canonical !== signedPayload) badMessage('no está en forma canónica RFC 8785');
  return value as Record<string, unknown>;
}

/** Lee el `signed_payload` guardado: canónico, claves exactas y dominio de política (separación de dominio). */
export function parseSkillPolicyMessage(signedPayload: string): SkillPolicyMessage {
  const value = readMessageJson(signedPayload);
  if (Object.keys(value).sort().join() !== MESSAGE_KEYS.join()) badMessage('claves distintas de las esperadas');
  const { domain, escrowId, skillPolicyHash, issuedAt } = value;
  if (domain !== SIGN_DOMAINS.SKILL_POLICY) throw new SkillPolicyError('WRONG_DOMAIN', String(domain));
  if (typeof escrowId !== 'string' || typeof skillPolicyHash !== 'string' || typeof issuedAt !== 'string') badMessage('campos deben ser texto');
  checkMessageFields({ escrowId, skillPolicyHash, issuedAt });
  return { domain, escrowId, skillPolicyHash, issuedAt };
}
