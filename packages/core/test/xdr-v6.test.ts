// V6: se alteran las autorizaciones del XDR real sin tocar la operación.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Address, Keypair, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { checkTransaction, type XdrExpected } from '../src/index.ts';
import { at, approveExpected, chainFor, fundExpected, readFixture, recorded } from './fixtures.ts';

const checkInvocation = (xdr: string, expected: XdrExpected) => checkTransaction(xdr, expected, chainFor(expected.action === 'fund' ? 'fund.xdr' : 'approve.xdr'));

const FUND = readFixture('fund.xdr');
const APPROVE = readFixture('approve.xdr');

type Auth = xdr.SorobanAuthorizationEntry;

function rewrite(envelope: string, change: (auth: Auth[], tx: xdr.Transaction) => Auth[]): string {
  const parsed = xdr.TransactionEnvelope.fromXDR(envelope, 'base64');
  const tx = parsed.v1().tx();
  const operation = at(tx.operations(), 0).body().invokeHostFunctionOp();
  operation.auth(change(operation.auth(), tx));
  return parsed.toXDR('base64');
}

const transferOf = (auth: Auth[]) => at(at(auth, 0).rootInvocation().subInvocations(), 0);

function setTransferArg(position: number, value: xdr.ScVal): string {
  return rewrite(FUND, (auth) => {
    transferOf(auth).function().contractFn().args()[position] = value;
    return auth;
  });
}

function withAddressCredential(address: string, expirationLedger: number): string {
  return rewrite(FUND, (auth) => {
    const credentials = xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({
      address: new Address(address).toScAddress(), nonce: xdr.Int64.fromString('1'),
      signatureExpirationLedger: expirationLedger, signature: xdr.ScVal.scvVoid(),
    }));
    at(auth, 0).credentials(credentials);
    return auth;
  });
}

function rejects(envelope: string, expected: XdrExpected, detail: RegExp): void {
  const check = checkInvocation(envelope, expected);
  assert.ok(!check.ok, 'debía rechazarse');
  assert.equal(check.layer, 'V6', `capa del rechazo: ${check.detail}`);
  assert.match(check.detail, detail, 'motivo del rechazo');
}

describe('V6 autorizaciones', () => {
  it('la reescritura sin cambios sigue siendo aceptada', () => {
    assert.ok(checkInvocation(rewrite(FUND, (auth) => auth), fundExpected()).ok, 'control de la reescritura');
  });

  it('rechaza fund sin autorizaciones', () => {
    rejects(rewrite(FUND, () => []), fundExpected(), /exactamente una autorización/);
  });

  it('rechaza una autorización adicional', () => {
    rejects(rewrite(FUND, (auth) => [at(auth, 0), at(auth, 0)]), fundExpected(), /exactamente una autorización/);
  });

  it('rechaza una transferencia por otro monto', () => {
    rejects(setTransferArg(2, nativeToScVal(20_000_000n, { type: 'i128' })), fundExpected(), /transferencia: argumentos/);
  });

  it('rechaza una transferencia hacia otra cuenta', () => {
    rejects(setTransferArg(1, new Address(recorded().auditor).toScVal()), fundExpected(), /transferencia: argumentos/);
  });

  it('rechaza una transferencia desde otra cuenta', () => {
    rejects(setTransferArg(0, new Address(recorded().auditor).toScVal()), fundExpected(), /transferencia: argumentos/);
  });

  it('rechaza una transferencia en otro token', () => {
    const envelope = rewrite(FUND, (auth) => {
      transferOf(auth).function().contractFn().contractAddress(new Address(recorded().contractId).toScAddress());
      return auth;
    });
    rejects(envelope, fundExpected(), /transferencia: contrato/);
  });

  it('rechaza una función distinta de transfer', () => {
    const envelope = rewrite(FUND, (auth) => {
      transferOf(auth).function().contractFn().functionName('approve');
      return auth;
    });
    rejects(envelope, fundExpected(), /transferencia: función/);
  });

  it('rechaza una segunda sub-invocación', () => {
    const envelope = rewrite(FUND, (auth) => {
      at(auth, 0).rootInvocation().subInvocations([transferOf(auth), transferOf(auth)]);
      return auth;
    });
    rejects(envelope, fundExpected(), /exactamente una sub-invocación/);
  });

  it('rechaza un nivel adicional bajo la transferencia', () => {
    const envelope = rewrite(FUND, (auth) => {
      const transfer = transferOf(auth);
      transfer.subInvocations([new xdr.SorobanAuthorizedInvocation({ function: transfer.function(), subInvocations: [] })]);
      return auth;
    });
    rejects(envelope, fundExpected(), /niveles adicionales/);
  });

  it('rechaza una sub-invocación en approve', () => {
    const transfer = transferOf(at(xdr.TransactionEnvelope.fromXDR(FUND, 'base64').v1().tx().operations(), 0).body().invokeHostFunctionOp().auth());
    const envelope = rewrite(APPROVE, (auth) => {
      at(auth, 0).rootInvocation().subInvocations([transfer]);
      return auth;
    });
    rejects(envelope, approveExpected(), /no admite sub-invocaciones/);
  });

  it('rechaza una invocación raíz distinta de la operación', () => {
    const envelope = rewrite(FUND, (auth) => {
      at(auth, 0).rootInvocation().function().contractFn().args()[2] = nativeToScVal(1n, { type: 'i128' });
      return auth;
    });
    rejects(envelope, fundExpected(), /invocación raíz: argumentos/);
  });

  it('un origen ajeno con credencial de origen se detiene ya en V2', () => {
    const envelope = rewrite(FUND, (auth, tx) => {
      tx.sourceAccount(xdr.MuxedAccount.keyTypeEd25519(Keypair.fromPublicKey(recorded().auditor).rawPublicKey()));
      return auth;
    });
    const check = checkInvocation(envelope, fundExpected());
    assert.deepEqual(check.ok ? 'aceptado' : [check.layer, check.detail], ['V2', 'el origen no es la cuenta esperada'], 'capa y motivo');
  });

  it('rechaza una credencial de dirección ajena', () => {
    rejects(withAddressCredential(recorded().auditor, 10), fundExpected(), /no pertenece a la tesorería/);
  });

  it('rechaza una expiración de firma sobre el límite', () => {
    rejects(withAddressCredential(recorded().treasury, 1001), fundExpected(), /expiración/);
  });

  it('acepta la credencial de dirección de la tesorería dentro del límite', () => {
    assert.ok(checkInvocation(withAddressCredential(recorded().treasury, 1000), fundExpected()).ok, 'credencial admitida por §8');
  });
});
