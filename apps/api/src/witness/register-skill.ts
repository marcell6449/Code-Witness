// POST /api/escrows/register-skill (CLAUDE.md §13): las mismas condiciones de G0 (§7) se exigen al registrar.
// Firma Cavos de `signedPayload`, dominio, escrowId, hash del SKILL.md del disco, verificador, signer y approver.
import {
  SkillPolicyError, parseSkillPolicy, parseSkillPolicyMessage, skillPolicyHash, verifyCavosSignature,
  type SkillPolicyConfig, type SkillPolicyMessage,
} from '@code-witness/core';
import type { ApiContract } from '@code-witness/contracts';
import { ApiError } from '../errors.ts';
import type { LoadSigners } from '../horizon.ts';
import type { PolicyStore } from './policy-store.ts';

/** Tolerancia de reloj del navegador de tesorería frente al servidor. */
export const MAX_CLOCK_SKEW_MS = 5 * 60_000;

export type RegisterSkillRequest = ApiContract['POST /api/escrows/register-skill']['in'];
export interface RegisterSkillDeps {
  readSkill: () => Promise<string>; antifraudPubkey: string; loadSigners: LoadSigners;
  loadApprovers: (escrowId: string) => Promise<string[]>; policies: PolicyStore; now: () => Date;
}
interface DiskSkill { markdown: string; policy: SkillPolicyConfig; }

function readMessage(signedPayload: string): SkillPolicyMessage {
  try {
    return parseSkillPolicyMessage(signedPayload);
  } catch (error) {
    if (!(error instanceof SkillPolicyError)) throw error;
    throw new ApiError(error.code === 'WRONG_DOMAIN' ? 'WRONG_DOMAIN' : 'INVALID_MESSAGE', error.detail);
  }
}

function checkMessage(message: SkillPolicyMessage, request: RegisterSkillRequest, now: Date): void {
  if (message.escrowId !== request.escrowId) throw new ApiError('ESCROW_MISMATCH', 'el escrowId firmado no es el de la petición');
  if (Date.parse(message.issuedAt) > now.getTime() + MAX_CLOCK_SKEW_MS) {
    throw new ApiError('ISSUED_IN_FUTURE', `issuedAt adelantado más de ${MAX_CLOCK_SKEW_MS / 1000} s`);
  }
}

/** Bytes exactos que firmó Cavos (UTF-8 del canónico) y la firma ya decodificada. */
interface SignedBytes { payload: Uint8Array; signature: Uint8Array; }

const decode = (request: RegisterSkillRequest): SignedBytes => ({
  payload: new TextEncoder().encode(request.signedPayload), signature: Buffer.from(request.signature, 'base64'),
});

function checkSignature(controlPubkey: string, { payload, signature }: SignedBytes): void {
  if (!verifyCavosSignature({ controlPubkey, message: payload, signature })) {
    throw new ApiError('INVALID_SIG', 'la firma Cavos no verifica con controlPubkey sobre signedPayload');
  }
}

async function readDiskSkill(readSkill: RegisterSkillDeps['readSkill']): Promise<string> {
  try {
    return await readSkill();
  } catch {
    throw new ApiError('SKILL_INVALID', 'no se pudo leer el SKILL.md del disco (SKILL_FILE_PATH)');
  }
}

function parsePolicy(markdown: string): SkillPolicyConfig {
  try {
    return parseSkillPolicy(markdown);
  } catch (error) {
    if (!(error instanceof SkillPolicyError)) throw error;
    throw new ApiError('SKILL_INVALID', `front matter del SKILL.md (${error.code}): ${error.detail}`);
  }
}

/** El hash firmado tiene que ser el del archivo en disco, nunca uno enviado por el cliente (§7 G0). */
async function checkDiskSkill(deps: RegisterSkillDeps, message: SkillPolicyMessage): Promise<DiskSkill> {
  const markdown = await readDiskSkill(deps.readSkill);
  if (skillPolicyHash(markdown) !== message.skillPolicyHash) throw new ApiError('SKILL_POISONING', 'el SKILL.md del disco no es el firmado');
  const policy = parsePolicy(markdown);
  if (policy.verifier_pubkey !== deps.antifraudPubkey) throw new ApiError('UNKNOWN_ISSUER', 'verifier_pubkey no es ANTIFRAUD_PUBKEY');
  return { markdown, policy };
}

async function checkAccounts(deps: RegisterSkillDeps, request: RegisterSkillRequest): Promise<void> {
  const [signers, approvers] = await Promise.all([deps.loadSigners(request.treasuryAccount), deps.loadApprovers(request.escrowId)]);
  const control = signers.find((signer) => signer.key === request.controlPubkey);
  if (!control || control.weight <= 0) throw new ApiError('CONTROL_NOT_SIGNER', 'controlPubkey no es signer con peso > 0 de la tesorería');
  if (!approvers.includes(request.treasuryAccount)) throw new ApiError('TREASURY_NOT_APPROVER', 'la tesorería no está en roles.approvers');
}

export async function registerSkill(request: RegisterSkillRequest, deps: RegisterSkillDeps): Promise<{ policyId: number }> {
  const message = readMessage(request.signedPayload);
  checkMessage(message, request, deps.now());
  const signed = decode(request);
  checkSignature(request.controlPubkey, signed);
  const skill = await checkDiskSkill(deps, message);
  await checkAccounts(deps, request);
  return deps.policies.replaceActive({
    escrowId: request.escrowId, skillMarkdown: skill.markdown, policy: skill.policy,
    skillPolicyHash: Buffer.from(message.skillPolicyHash, 'hex'), signedPayload: signed.payload, signature: signed.signature,
    treasuryAccount: request.treasuryAccount, controlPubkey: request.controlPubkey, issuedAt: new Date(message.issuedAt),
  });
}
