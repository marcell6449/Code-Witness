import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { prefixedMessageBytes } from '@cavos/kit';
import { Keypair } from '@stellar/stellar-sdk';
import type { AccountSummary } from '../src/lib/horizon.ts';
import { FIXTURE_MESSAGE, SignFixtureError, buildSignFixture, horizonSnapshot, type SignFixtureInput } from '../src/lib/sign-fixture.ts';

const NOW = new Date('2026-12-03T15:00:00.000Z');
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

function signedInput(message = FIXTURE_MESSAGE, signer = Keypair.random()): SignFixtureInput {
  const signature = new Uint8Array(signer.sign(Buffer.from(prefixedMessageBytes(utf8(message)))));
  const horizon = { signers: [{ key: signer.publicKey(), weight: 1 }], thresholds: { low: 0, med: 0, high: 0 } };
  return { message, account: signer.publicKey(), signature: { signature, publicKey: signer.publicKey(), curve: 'ed25519' }, horizon, now: NOW };
}

function expectCode(input: SignFixtureInput, code: string): void {
  assert.throws(() => buildSignFixture(input), (e: unknown) => e instanceof SignFixtureError && e.code === code, `debe fallar con ${code}`);
}

describe('buildSignFixture', () => {
  it('acepta una firma válida y guarda mensaje, llave y firma en base64', () => {
    const input = signedInput();
    const fixture = buildSignFixture(input);
    assert.equal(fixture.message, FIXTURE_MESSAGE, 'mensaje original');
    assert.equal(fixture.publicKey, input.signature.publicKey, 'llave de control');
    assert.equal(Buffer.from(fixture.signatureBase64, 'base64').length, 64, 'firma ed25519 de 64 bytes');
    assert.equal(fixture.createdAt, NOW.toISOString(), 'fecha inyectada');
  });

  it('el mensaje fijo trae tilde y eñe', () => {
    assert.match(FIXTURE_MESSAGE, /ó/, 'tilde');
    assert.match(FIXTURE_MESSAGE, /ñ/, 'eñe');
  });

  it('el prefijo cuenta bytes UTF-8, no caracteres', () => {
    const fixture = buildSignFixture(signedInput());
    const prefixed = Buffer.from(fixture.prefixedMessageBase64, 'base64').toString('utf8');
    assert.equal(prefixed, `Cavos Signed Message:\n${utf8(FIXTURE_MESSAGE).length}\n${FIXTURE_MESSAGE}`, 'longitud en bytes');
    assert.notEqual(utf8(FIXTURE_MESSAGE).length, FIXTURE_MESSAGE.length, 'el mensaje tiene caracteres multibyte');
  });

  it('rechaza una firma hecha sobre otro mensaje', () => {
    expectCode({ ...signedInput('otro mensaje'), message: FIXTURE_MESSAGE }, 'INVALID_SIGNATURE');
  });

  it('rechaza una firma de una llave distinta a publicKey', () => {
    const input = signedInput();
    expectCode({ ...input, signature: { ...input.signature, publicKey: Keypair.random().publicKey() } }, 'INVALID_SIGNATURE');
  });

  it('rechaza una curva que no es ed25519', () => {
    const input = signedInput();
    expectCode({ ...input, signature: { ...input.signature, curve: 'stark' } }, 'UNSUPPORTED_CURVE');
  });

  it('rechaza una firma que no mide 64 bytes', () => {
    const input = signedInput();
    expectCode({ ...input, signature: { ...input.signature, signature: new Uint8Array(63) } }, 'BAD_SIGNATURE_LENGTH');
  });

  it('rechaza una publicKey que no es cuenta G', () => {
    const input = signedInput();
    expectCode({ ...input, signature: { ...input.signature, publicKey: 'GNOVALIDA' } }, 'BAD_PUBLIC_KEY');
  });

  it('copia signers y thresholds de Horizon en el fixture', () => {
    const input = signedInput();
    assert.deepEqual(buildSignFixture(input).horizon, input.horizon, 'estado de la cuenta al firmar');
  });

  it('rechaza una llave de control que no es signer de la cuenta', () => {
    const input = signedInput();
    expectCode({ ...input, horizon: { ...input.horizon, signers: [{ key: Keypair.random().publicKey(), weight: 1 }] } }, 'CONTROL_NOT_SIGNER');
  });

  it('rechaza una llave de control con peso 0', () => {
    const input = signedInput();
    expectCode({ ...input, horizon: { ...input.horizon, signers: [{ key: input.signature.publicKey, weight: 0 }] } }, 'CONTROL_NOT_SIGNER');
  });
});

describe('horizonSnapshot', () => {
  it('toma signers y thresholds de una cuenta existente', () => {
    const summary: AccountSummary = {
      exists: true, xlm: '0.0000000', usdc: null, numSponsored: 1,
      signers: [{ key: `G${'A'.repeat(55)}`, weight: 1 }], thresholds: { low: 0, med: 0, high: 0 },
    };
    assert.deepEqual(horizonSnapshot(summary), { signers: summary.signers, thresholds: summary.thresholds }, 'copia exacta');
  });

  it('rechaza una cuenta que aún no existe en la red', () => {
    assert.throws(() => horizonSnapshot({ exists: false }), (e: unknown) => e instanceof SignFixtureError && e.code === 'ACCOUNT_NOT_FOUND', 'sin cuenta no hay signer');
  });
});
