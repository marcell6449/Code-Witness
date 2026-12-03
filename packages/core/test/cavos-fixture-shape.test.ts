// Lector estricto del fixture real de signMessage (apps/web/src/lib/sign-fixture.ts lo descarga). Corre siempre:
// prueba el lector con objetos sintéticos de la misma forma; la firma real se verifica en cavos-signature.test.ts.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { parseCavosFixture, CavosFixtureError } from './cavos-fixture.ts';

const key = Keypair.random().publicKey();
const valid = () => ({
  message: 'Code Witness: aprobación ñ', messageUtf8Base64: 'AA==', prefixedMessageBase64: 'AA==', account: key, publicKey: key,
  signatureBase64: Buffer.alloc(64, 1).toString('base64'), curve: 'ed25519',
  horizon: { signers: [{ key, weight: 1 }], thresholds: { low: 0, med: 0, high: 0 } }, createdAt: '2026-12-03T15:00:00.000Z',
});

function rejects(value: unknown, field: RegExp): void {
  assert.throws(() => parseCavosFixture(value), (e: unknown) => e instanceof CavosFixtureError && field.test(e.message), `debía rechazar ${field}`);
}

describe('parseCavosFixture', () => {
  it('acepta la forma que descarga la tarjeta signMessage', () => {
    assert.equal(parseCavosFixture(valid()).publicKey, key, 'forma completa');
  });

  it('rechaza algo que no es un objeto', () => rejects('texto', /objeto/));
  it('rechaza un campo de texto faltante', () => rejects({ ...valid(), signatureBase64: undefined }, /signatureBase64/));
  it('rechaza una curva que no es ed25519', () => rejects({ ...valid(), curve: 'secp256k1' }, /curve/));
  it('rechaza una llave que no es G…', () => rejects({ ...valid(), publicKey: 'GNOVALIDA' }, /publicKey/));
  it('rechaza una firma que no mide 64 bytes', () => rejects({ ...valid(), signatureBase64: Buffer.alloc(63).toString('base64') }, /64 bytes/));
  it('rechaza signers mal formados', () => rejects({ ...valid(), horizon: { signers: [{ key, weight: '1' }] } }, /signers/));
});
