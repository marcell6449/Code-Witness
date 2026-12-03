// Firmas off-chain de Cavos (signMessage): fixture B04, registro SKILL.md (§10) y revisión human_approval (§8).
import { formatUsdc } from '@code-witness/core';

const STELLAR_ACCOUNT = /^G[A-Z2-7]{55}$/;
const CONTRACT_ID = /^C[A-Z2-7]{55}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const SIGNATURE_BYTES = 64;
const MAX_CHALLENGE_TTL_MS = 35 * 60_000;
const RECEIPT_KEYS = [
  'amount', 'domain', 'escrowId', 'expiresAt', 'invoiceHash', 'issuedAt',
  'milestoneIndex', 'milestoneNonce', 'receiver', 'result', 'skillPolicyHash', 'type',
].join(',');

export const DEFAULT_TEST_MESSAGE = 'aprobación ñ';
export const SKILL_POLICY_DOMAIN = 'codewitness:v1:skill_policy';
export const RECEIPT_DOMAIN = 'codewitness:v1:receipt';

/** SHA-256 normalizado de los SKILL.md con ANTIFRAUD_PUBKEY real. */
export const SKILL_HASHES = {
  rehearsal: '1868142f5b406bfb32b4c2d67e7c6d15bacffc18c8300f50f4f76831c35c9c21',
  final: 'e59dd256f9284030c54b964b16a8273046ce76c6a8fa4e34860f5e851ac50c8f',
} as const;

export interface MessageFixture { message: string; signatureBase64: string; publicKey: string; curve: string }
export interface HumanChallengeView {
  escrowId: string; milestoneIndex: number; receiver: string; amount: string;
  invoiceHash: string; milestoneNonce: string; skillPolicyHash: string; issuedAt: string; expiresAt: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function formatMessageFixture(
  message: string,
  result: { signature: Uint8Array; publicKey: string; curve?: string },
): MessageFixture {
  if (message.length === 0) throw new Error('el mensaje no puede estar vacío');
  if (result.signature.length !== SIGNATURE_BYTES) throw new Error('la firma debe medir 64 bytes');
  if (!STELLAR_ACCOUNT.test(result.publicKey)) throw new Error('publicKey inválida');
  return { message, signatureBase64: bytesToBase64(result.signature), publicKey: result.publicKey, curve: result.curve ?? 'ed25519' };
}

export function buildSkillPolicyCanonical(escrowId: string, skillPolicyHash: string, issuedAt: string): string {
  if (!CONTRACT_ID.test(escrowId)) throw new Error('escrowId inválido para registrar política');
  if (!HEX64.test(skillPolicyHash)) throw new Error('skillPolicyHash debe ser hex de 64');
  if (!issuedAt.trim()) throw new Error('issuedAt requerido');
  // Claves planas ordenadas lexicográficamente (d < e < i < s): idéntico a RFC 8785.
  return JSON.stringify({ domain: SKILL_POLICY_DOMAIN, escrowId, issuedAt, skillPolicyHash });
}

const expectStr = (rec: Record<string, unknown>, key: string, pattern?: RegExp): string => {
  const val = rec[key];
  if (typeof val !== 'string' || (pattern && !pattern.test(val))) throw new Error(`campo ${key} inválido en reto`);
  return val;
};

function checkChallengeWindow(issuedAt: string, expiresAt: string, nowMs: number): void {
  const issued = Date.parse(issuedAt);
  const expires = Date.parse(expiresAt);
  if (!Number.isFinite(issued) || !Number.isFinite(expires)) throw new Error('fechas ISO inválidas en el reto');
  if (expires <= nowMs) throw new Error('el reto de aprobación ya venció');
  if (expires <= issued || expires - issued > MAX_CHALLENGE_TTL_MS) throw new Error('TTL del reto fuera de límite (máx. 30 min)');
}

function canonicalReceiptString(rec: Record<string, unknown>): string {
  return JSON.stringify({
    amount: rec['amount'], domain: rec['domain'], escrowId: rec['escrowId'], expiresAt: rec['expiresAt'],
    invoiceHash: rec['invoiceHash'], issuedAt: rec['issuedAt'], milestoneIndex: rec['milestoneIndex'],
    milestoneNonce: rec['milestoneNonce'], receiver: rec['receiver'], result: rec['result'],
    skillPolicyHash: rec['skillPolicyHash'], type: rec['type'],
  });
}

export interface ChallengeExpected {
  escrowId: string;
  milestoneIndex: number;
  expectedSkillHash?: string;
  expectedReceiver?: string;
  expectedAmount?: string;
  nowMs?: number;
}

function checkExpectedReceiptFields(view: HumanChallengeView, expected: ChallengeExpected): void {
  if (expected.expectedSkillHash && view.skillPolicyHash !== expected.expectedSkillHash) {
    throw new Error('skillPolicyHash no coincide con SKILL.md');
  }
  if (expected.expectedReceiver && view.receiver !== expected.expectedReceiver) {
    throw new Error('el receptor del reto no coincide con el proveedor fijado');
  }
  if (expected.expectedAmount && view.amount !== formatUsdc(expected.expectedAmount)) {
    throw new Error('el monto del reto no coincide con el hito fijado');
  }
}

export function parseHumanApprovalChallenge(canonical: string, expected: ChallengeExpected): HumanChallengeView {
  const parsed: unknown = JSON.parse(canonical);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('reto mal formado');
  const rec = parsed as Record<string, unknown>;
  if (Object.keys(rec).sort().join(',') !== RECEIPT_KEYS) throw new Error('el reto contiene campos faltantes o extra');
  if (canonicalReceiptString(rec) !== canonical) throw new Error('el reto no está en forma canónica RFC 8785');
  if (rec['domain'] !== RECEIPT_DOMAIN || rec['type'] !== 'human_approval') throw new Error('dominio o tipo de recibo inválido');
  if (rec['escrowId'] !== expected.escrowId || rec['milestoneIndex'] !== expected.milestoneIndex) throw new Error('reto corresponde a otro escrow u hito');
  if (rec['result'] !== 'approved') throw new Error('result debe ser approved');
  const [issuedAt, expiresAt] = [expectStr(rec, 'issuedAt'), expectStr(rec, 'expiresAt')];
  checkChallengeWindow(issuedAt, expiresAt, expected.nowMs ?? Date.now());
  const view: HumanChallengeView = {
    escrowId: expected.escrowId, milestoneIndex: expected.milestoneIndex,
    receiver: expectStr(rec, 'receiver', STELLAR_ACCOUNT), amount: formatUsdc(expectStr(rec, 'amount')),
    invoiceHash: expectStr(rec, 'invoiceHash', HEX64), milestoneNonce: expectStr(rec, 'milestoneNonce', HEX64),
    skillPolicyHash: expectStr(rec, 'skillPolicyHash', HEX64), issuedAt, expiresAt,
  };
  checkExpectedReceiptFields(view, expected);
  return view;
}
