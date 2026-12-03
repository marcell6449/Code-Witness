// signMessage revisado campo por campo (CLAUDE.md §8): human_approval contra NEXT_PUBLIC_* y el escrow leído
// por el RPC del navegador; skill_policy armado por el propio navegador.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { canonicalJson } from '@code-witness/core/canonical';
import { ReviewError, RECEIPT_TTL_MS, reviewHumanChallenge, skillPolicyMessage, type HumanContext } from '../src/lib/message-review.ts';
import { fixtureConfig, recorded } from './web-fixtures.ts';

const NOW = new Date('2026-12-05T15:00:00.000Z');
const EVIDENCE = 'ab'.repeat(32);

function context(): HumanContext {
  const escrow = structuredClone(recorded().escrow);
  const third = escrow.milestones[2];
  if (!third) throw new Error('fixture sin hito 3');
  third.evidence = EVIDENCE;
  return { escrowId: recorded().contractId, milestoneIndex: 2, skillPolicyHash: fixtureConfig().skillPolicyHash, escrow, now: NOW };
}

function payload(change: Record<string, unknown> = {}): string {
  return canonicalJson({
    domain: 'codewitness:v1:receipt', type: 'human_approval', escrowId: recorded().contractId, milestoneIndex: 2,
    receiver: recorded().supplier, amount: '0.4000000', invoiceHash: EVIDENCE, milestoneNonce: 'cd'.repeat(32),
    skillPolicyHash: fixtureConfig().skillPolicyHash, result: 'approved',
    issuedAt: NOW.toISOString(), expiresAt: new Date(NOW.getTime() + RECEIPT_TTL_MS).toISOString(), ...change,
  });
}

function fieldsOf(canonical: string): string[] {
  try {
    reviewHumanChallenge(canonical, context());
  } catch (error) {
    if (error instanceof ReviewError) return error.fields;
    throw error;
  }
  return [];
}

describe('reviewHumanChallenge', () => {
  it('acepta el payload que coincide con on-chain y configuración', () => {
    assert.equal(reviewHumanChallenge(payload(), context()).amount, '0.4000000');
  });

  for (const [field, value] of [
    ['receiver', recorded().agent], ['amount', '4.0000000'], ['escrowId', recorded().usdcSac], ['milestoneIndex', 1],
    ['invoiceHash', 'ef'.repeat(32)], ['skillPolicyHash', '00'.repeat(32)], ['domain', 'codewitness:v1:skill_policy'],
    ['type', 'antifraud'], ['result', 'rejected'],
  ] as const) {
    it(`rechaza ${field} distinto`, () => {
      assert.ok(fieldsOf(payload({ [field]: value })).includes(field), `${field} señalado`);
    });
  }

  it('rechaza vigencia distinta de 30 min o vencida', () => {
    assert.ok(fieldsOf(payload({ expiresAt: new Date(NOW.getTime() + RECEIPT_TTL_MS * 2).toISOString() })).includes('expiresAt'));
    const old = new Date(NOW.getTime() - RECEIPT_TTL_MS - 1000);
    assert.ok(fieldsOf(payload({ issuedAt: old.toISOString(), expiresAt: new Date(old.getTime() + RECEIPT_TTL_MS).toISOString() })).includes('expiresAt'));
  });

  it('rechaza issuedAt en el futuro', () => {
    const later = new Date(NOW.getTime() + 10 * 60_000);
    assert.ok(fieldsOf(payload({ issuedAt: later.toISOString(), expiresAt: new Date(later.getTime() + RECEIPT_TTL_MS).toISOString() })).includes('issuedAt'));
  });

  it('rechaza texto no canónico y claves extra', () => {
    assert.throws(() => reviewHumanChallenge(` ${payload()}`, context()), ReviewError);
    assert.throws(() => reviewHumanChallenge(payload({ extra: 1 }), context()), ReviewError);
  });
});

describe('skillPolicyMessage', () => {
  it('arma el mensaje canónico de §10 con valores del navegador', () => {
    const text = skillPolicyMessage(recorded().contractId, fixtureConfig().skillPolicyHash, NOW);
    assert.equal(text, canonicalJson({ domain: 'codewitness:v1:skill_policy', escrowId: recorded().contractId, skillPolicyHash: fixtureConfig().skillPolicyHash, issuedAt: NOW.toISOString() }));
  });
});
