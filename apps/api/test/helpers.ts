// Datos de prueba de register-skill: SKILL.md real del agente, firma "como Cavos" y dobles de red y BD.
import { readFileSync } from 'node:fs';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { SIGN_DOMAINS, canonicalJson, prefixedMessageBytes, skillPolicyHash } from '@code-witness/core';
import type { AccountSigner } from '../src/horizon.ts';
import type { NewPolicy, PolicyStore } from '../src/witness/policy-store.ts';
import type { RegisterSkillDeps, RegisterSkillRequest } from '../src/witness/register-skill.ts';

const AGENT_SKILL = new URL('../../../packages/agent/skills/codewitness-escrow/SKILL.md', import.meta.url);
/** El verificador de la prueba es una llave propia, no la ANTIFRAUD_PUBKEY real del archivo. */
const VERIFIER_LINE = /verifier_pubkey: ".*"/;

export const NOW = new Date('2026-12-03T15:00:00.000Z');
export const ESCROW_ID = StrKey.encodeContract(Buffer.alloc(32, 7));
export const antifraud = Keypair.random();
export const treasury = Keypair.random();
export const control = Keypair.random();
export const SKILL = readFileSync(AGENT_SKILL, 'utf8').replace(VERIFIER_LINE, `verifier_pubkey: "${antifraud.publicKey()}"`);

export interface PayloadFields { domain?: string; escrowId?: string; skillPolicyHash?: string; issuedAt?: string; }

export function signedPayload(fields: PayloadFields = {}): string {
  return canonicalJson({
    domain: SIGN_DOMAINS.SKILL_POLICY, escrowId: ESCROW_ID, skillPolicyHash: skillPolicyHash(SKILL), issuedAt: NOW.toISOString(), ...fields,
  });
}

/** Lo que hace `wallet.signMessage(canonical)` de Cavos: Ed25519 sobre prefijo + bytes UTF-8. */
export function cavosSign(signer: Keypair, payload: string): string {
  const prefixed = prefixedMessageBytes(new TextEncoder().encode(payload));
  return signer.sign(Buffer.from(prefixed)).toString('base64');
}

export function validRequest(overrides: Partial<RegisterSkillRequest> = {}): RegisterSkillRequest {
  const payload = overrides.signedPayload ?? signedPayload();
  return {
    escrowId: ESCROW_ID, treasuryAccount: treasury.publicKey(), controlPubkey: control.publicKey(),
    signedPayload: payload, signature: cavosSign(control, payload), ...overrides,
  };
}

export interface FakeStore extends PolicyStore { saved: NewPolicy[]; }

export function fakeStore(): FakeStore {
  const saved: NewPolicy[] = [];
  return { saved, replaceActive: async (policy) => { saved.push(policy); return { policyId: saved.length }; } };
}

export interface FakeDeps extends RegisterSkillDeps { policies: FakeStore; }

export function fakeDeps(overrides: Partial<RegisterSkillDeps> = {}): FakeDeps {
  const signers: AccountSigner[] = [{ key: treasury.publicKey(), weight: 0 }, { key: control.publicKey(), weight: 1 }];
  return {
    readSkill: async () => SKILL,
    antifraudPubkey: antifraud.publicKey(),
    loadSigners: async () => signers,
    loadApprovers: async () => [Keypair.random().publicKey(), treasury.publicKey()],
    now: () => NOW,
    ...overrides,
    policies: fakeStore(),
  };
}
