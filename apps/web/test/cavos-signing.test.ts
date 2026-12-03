import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { DEFAULT_TEST_MESSAGE, formatMessageFixture } from '../src/lib/cavos-signing.ts';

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
});
