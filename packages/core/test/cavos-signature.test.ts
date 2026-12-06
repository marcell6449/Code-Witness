import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { CAVOS_MESSAGE_PREFIX, prefixedMessageBytes, verifyCavosSignature } from '../src/index.ts';
import { parseCavosFixture, type CavosFixture } from './cavos-fixture.ts';

/** Fixture que descarga la tarjeta signMessage de B04 (apps/web/src/lib/sign-fixture.ts). */
const REAL_FIXTURE = new URL('./fixtures/cavos-sign-message.json', import.meta.url);
const MESSAGE = 'Code Witness: aprobación ñ';
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

/** Firma como Cavos: Ed25519 sobre el mensaje con prefijo. */
function cavosSign(keypair: Keypair, message: Uint8Array): Uint8Array {
  return keypair.sign(Buffer.from(prefixedMessageBytes(message)));
}

describe('prefixedMessageBytes', () => {
  it('cuenta la longitud en bytes UTF-8, no en caracteres', () => {
    const message = utf8('aprobación ñ');
    const expected = `${CAVOS_MESSAGE_PREFIX}14\naprobación ñ`;
    assert.equal(Buffer.from(prefixedMessageBytes(message)).toString('utf8'), expected, '12 caracteres, 14 bytes');
  });

  it('acepta un mensaje vacío', () => {
    assert.equal(Buffer.from(prefixedMessageBytes(new Uint8Array())).toString('utf8'), `${CAVOS_MESSAGE_PREFIX}0\n`, 'longitud 0');
  });

  it('rechaza un string en lugar de bytes', () => {
    const notBytes: unknown = MESSAGE;
    assert.throws(() => prefixedMessageBytes(notBytes as Uint8Array), TypeError, 'un string contaría unidades UTF-16');
  });
});

describe('verifyCavosSignature con firma sintética', () => {
  const keypair = Keypair.random();
  const message = utf8(MESSAGE);
  const signature = cavosSign(keypair, message);

  it('acepta la firma de la llave de control sobre el mensaje con prefijo', () => {
    assert.equal(verifyCavosSignature({ controlPubkey: keypair.publicKey(), message, signature }), true, 'firma válida');
  });

  it('rechaza un mensaje alterado', () => {
    assert.equal(verifyCavosSignature({ controlPubkey: keypair.publicKey(), message: utf8(`${MESSAGE}!`), signature }), false, 'mensaje distinto');
  });

  it('rechaza otra llave de control', () => {
    assert.equal(verifyCavosSignature({ controlPubkey: Keypair.random().publicKey(), message, signature }), false, 'llave ajena');
  });

  it('rechaza una firma sobre el mensaje sin prefijo', () => {
    const raw = keypair.sign(Buffer.from(message));
    assert.equal(verifyCavosSignature({ controlPubkey: keypair.publicKey(), message, signature: raw }), false, 'falta el prefijo Cavos');
  });

  it('rechaza una firma de longitud distinta de 64 bytes', () => {
    assert.equal(verifyCavosSignature({ controlPubkey: keypair.publicKey(), message, signature: signature.slice(1) }), false, '63 bytes');
  });

  it('rechaza una llave de control mal formada', () => {
    assert.equal(verifyCavosSignature({ controlPubkey: 'GNOVALIDA', message, signature }), false, 'no es G… válida');
  });
});

const readRealFixture = (): CavosFixture => parseCavosFixture(JSON.parse(readFileSync(REAL_FIXTURE, 'utf8')));

const PENDING = existsSync(REAL_FIXTURE) ? false : 'falta test/fixtures/cavos-sign-message.json (firma real de B04)';

describe('verifyCavosSignature con la firma real de Cavos (B04)', () => {
  it('verifica la firma real sobre "aprobación ñ"', { skip: PENDING }, () => {
    const fixture = readRealFixture();
    assert.equal(fixture.message, MESSAGE, 'el fixture debe firmar el mensaje con tilde y eñe');
    const input = { controlPubkey: fixture.publicKey, message: utf8(fixture.message), signature: Buffer.from(fixture.signatureBase64, 'base64') };
    assert.equal(verifyCavosSignature(input), true, 'la firma real debe verificar con la copia de prefixedMessageBytes');
  });

  it('la llave de control es signer con peso mayor que 0 en Horizon', { skip: PENDING }, () => {
    const fixture = readRealFixture();
    const signer = fixture.horizon.signers.find((s) => s.key === fixture.publicKey);
    assert.ok(signer && signer.weight > 0, 'G0 exige peso > 0 para control_pubkey');
  });

  it('el prefijo que calculó @cavos/kit en el navegador es idéntico a la copia de core', { skip: PENDING }, () => {
    const fixture = readRealFixture();
    const core = Buffer.from(prefixedMessageBytes(utf8(fixture.message))).toString('base64');
    assert.equal(fixture.prefixedMessageBase64, core, 'cavos-prefix.ts debe seguir siendo copia fiel del kit 0.6.1');
  });

  it('los bytes firmados son el UTF-8 del mensaje', { skip: PENDING }, () => {
    const fixture = readRealFixture();
    assert.equal(fixture.messageUtf8Base64, Buffer.from(utf8(fixture.message)).toString('base64'), 'mensaje en UTF-8');
  });

  it('la firma real no verifica sobre otro mensaje', { skip: PENDING }, () => {
    const fixture = readRealFixture();
    const input = { controlPubkey: fixture.publicKey, message: utf8(`${fixture.message} `), signature: Buffer.from(fixture.signatureBase64, 'base64') };
    assert.equal(verifyCavosSignature(input), false, 'un byte extra invalida la firma');
  });
});
