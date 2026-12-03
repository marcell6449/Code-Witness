import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import {
  buildSkillPolicyCanonical, DEFAULT_TEST_MESSAGE, formatMessageFixture,
  parseHumanApprovalChallenge, SKILL_HASHES,
} from '../src/lib/cavos-signing.ts';

const ESCROW = `C${'A'.repeat(55)}`;
const RECEIVER = `G${'B'.repeat(55)}`;
const HASH64 = 'ab'.repeat(32);

describe('cavos-signing', () => {
  it('usa el mensaje de prueba con tilde y ñ por defecto', () => {
    assert.equal(DEFAULT_TEST_MESSAGE, 'aprobación ñ', 'mensaje requerido por CLAUDE.md §14');
  });

  it('formatea la firma a base64 con publicKey y curve', () => {
    const pair = Keypair.random();
    const signature = new Uint8Array(64).fill(7);
    const fixture = formatMessageFixture(DEFAULT_TEST_MESSAGE, { signature, publicKey: pair.publicKey(), curve: 'ed25519' });
    assert.deepEqual(fixture, {
      message: 'aprobación ñ',
      signatureBase64: Buffer.from(signature).toString('base64'),
      publicKey: pair.publicKey(),
      curve: 'ed25519',
    }, 'fixture serializable para entregar a A');
  });

  it('rechaza mensaje vacío o firma inválida', () => {
    const pair = Keypair.random();
    assert.throws(() => formatMessageFixture('', { signature: new Uint8Array(64), publicKey: pair.publicKey() }), Error, 'mensaje vacío');
    assert.throws(() => formatMessageFixture('hola', { signature: new Uint8Array(10), publicKey: pair.publicKey() }), Error, 'firma corta');
  });

  it('construye el payload canónico RFC 8785 de registro de política SKILL.md', () => {
    const canonical = buildSkillPolicyCanonical(ESCROW, SKILL_HASHES.rehearsal, '2026-12-03T00:00:00.000Z');
    const parsed = JSON.parse(canonical) as Record<string, string>;
    assert.equal(parsed['domain'], 'codewitness:v1:skill_policy', 'separación de dominio');
    assert.equal(parsed['escrowId'], ESCROW, 'atado al escrow');
    assert.equal(parsed['skillPolicyHash'], SKILL_HASHES.rehearsal, 'hash normalizado');
  });

  it('valida campo por campo el reto human_approval antes de firmar (§8)', () => {
    const valid = JSON.stringify({
      domain: 'codewitness:v1:receipt', type: 'human_approval', escrowId: ESCROW, milestoneIndex: 2,
      receiver: RECEIVER, amount: '0.4000000', invoiceHash: HASH64, milestoneNonce: 'cd'.repeat(32),
      skillPolicyHash: SKILL_HASHES.rehearsal, result: 'approved',
      issuedAt: '2026-12-03T00:00:00.000Z', expiresAt: '2026-12-03T00:30:00.000Z',
    });
    const parsed = parseHumanApprovalChallenge(valid, { escrowId: ESCROW, milestoneIndex: 2 });
    assert.equal(parsed.receiver, RECEIVER, 'decodifica receptor');
    assert.equal(parsed.amount, '0.4000000', 'decodifica monto');
    assert.throws(() => parseHumanApprovalChallenge(valid, { escrowId: ESCROW, milestoneIndex: 1 }), Error, 'hito distinto rechazado');
    assert.throws(() => parseHumanApprovalChallenge(valid.replace('"approved"', '"rejected"'), { escrowId: ESCROW, milestoneIndex: 2 }), Error, 'rechazado si result != approved');
  });
});
