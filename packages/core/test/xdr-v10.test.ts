// V10 (cuerpo firmado = revisado) y la variante de V1 del patrocinio, sobre los XDR reales.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Address, Keypair, xdr } from '@stellar/stellar-sdk';
import { guard } from '../src/xdr-call.ts';
import { checkSigned } from '../src/xdr-signed.ts';
import { checkSignedEnvelope, type XdrCheck, type XdrExpected } from '../src/index.ts';
import { at, chainFor, fundExpected, hostOperation, plainTransaction, readFixture, rewriteTx } from './fixtures.ts';

const FUND = readFixture('fund.xdr');
const control = Keypair.random();
const expected: XdrExpected = { ...fundExpected(), controlPubkey: control.publicKey() };

function rejected(result: XdrCheck, layer: string, detail: RegExp): void {
  assert.equal(result.ok, false, 'se esperaba un rechazo');
  if (result.ok) return;
  assert.equal(result.layer, layer, `capa del rechazo: ${result.detail}`);
  assert.match(result.detail, detail, 'motivo del rechazo');
}

function sign(envelope: string, ...signers: Keypair[]): string {
  const tx = plainTransaction(envelope);
  signers.forEach((signer) => tx.sign(signer));
  return tx.toXDR();
}

const v10 = (unsigned: string, signed: string) => guard('V10', {}, () => checkSigned(unsigned, signed, expected));

function withAddressCredential(envelope: string, signature: xdr.ScVal): string {
  return rewriteTx(envelope, (tx) => {
    at(hostOperation(tx).auth(), 0).credentials(xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({
      address: new Address(expected.treasury).toScAddress(), nonce: xdr.Int64.fromString('7'),
      signatureExpirationLedger: 500, signature,
    })));
  });
}

describe('V10 después de firmar', () => {
  it('acepta el mismo cuerpo con una firma de la clave de control', () => {
    assert.ok(v10(FUND, sign(FUND, control)).ok, 'firmado y revisado coinciden');
  });

  it('rechaza un sobre sin firma', () => {
    rejected(v10(FUND, FUND), 'V10', /exactamente una firma/);
  });

  it('rechaza una firma adicional', () => {
    rejected(v10(FUND, sign(FUND, control, Keypair.random())), 'V10', /exactamente una firma/);
  });

  it('rechaza la firma de otra clave', () => {
    rejected(v10(FUND, sign(FUND, Keypair.random())), 'V10', /no es de la clave de control/);
  });

  it('rechaza una firma inválida de la clave de control', () => {
    const forged = rewriteTx(FUND, () => undefined);
    const parsed = xdr.TransactionEnvelope.fromXDR(sign(forged, control), 'base64');
    at(parsed.v1().signatures(), 0).signature(Buffer.alloc(64, 1));
    rejected(v10(FUND, parsed.toXDR('base64')), 'V10', /no es válida/);
  });

  it('rechaza un cuerpo distinto del revisado', () => {
    const changed = rewriteTx(FUND, (tx) => tx.fee(tx.fee() + 1));
    rejected(v10(FUND, sign(changed, control)), 'V10', /cuerpo firmado no es el revisado/);
  });

  it('rechaza una autorización cambiada', () => {
    const changed = rewriteTx(FUND, (tx) => at(hostOperation(tx).auth(), 0).rootInvocation().subInvocations([]));
    rejected(v10(FUND, sign(changed, control)), 'V10', /autorización/);
  });

  it('acepta que la firma solo complete una credencial de dirección de la tesorería', () => {
    const unsigned = withAddressCredential(FUND, xdr.ScVal.scvVoid());
    const signed = sign(withAddressCredential(FUND, xdr.ScVal.scvVec([])), control);
    assert.ok(v10(unsigned, signed).ok, 'solo cambió la firma de la credencial');
  });
});

describe('checkSignedEnvelope (patrocinio)', () => {
  const chain = chainFor('fund.xdr');

  it('acepta la tx interna firmada por la clave de control', () => {
    assert.ok(checkSignedEnvelope(sign(FUND, control), expected, chain).ok, 'V1-V6 sobre la tx firmada');
  });

  it('rechaza la tx interna sin firma', () => {
    rejected(checkSignedEnvelope(FUND, expected, chain), 'V1', /exactamente una firma/);
  });

  it('rechaza la firma de otra clave', () => {
    rejected(checkSignedEnvelope(sign(FUND, Keypair.random()), expected, chain), 'V1', /clave de control/);
  });

  it('revalida la cabecera de la tx firmada', () => {
    const stale = { ...chain, accountSequence: chain.accountSequence + 1n };
    rejected(checkSignedEnvelope(sign(FUND, control), expected, stale), 'V2', /secuencia/);
  });
});
