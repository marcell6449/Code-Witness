// checkSignedApprove (aprobación humana, §9) sobre el XDR real de approve_milestones capturado en testnet.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Address, Keypair, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { checkSignedApprove, type ApproveSigned, type XdrCheck } from '../src/index.ts';
import { at, hostOperation, plainTransaction, readFixture, recorded, rewriteTx } from './fixtures.ts';

const APPROVE = readFixture('approve.xdr');
const control = Keypair.random();
const expected: ApproveSigned = { contractId: recorded().contractId, treasury: recorded().treasury, controlPubkey: control.publicKey(), milestoneIndex: 2 };

function sign(envelope: string, ...signers: Keypair[]): string {
  const tx = plainTransaction(envelope);
  signers.forEach((signer) => tx.sign(signer));
  return tx.toXDR();
}

function rejected(result: XdrCheck, layer: string, detail: RegExp): void {
  assert.equal(result.ok, false, 'se esperaba un rechazo');
  if (result.ok) return;
  assert.equal(result.layer, layer, `capa del rechazo: ${result.detail}`);
  assert.match(result.detail, detail, 'motivo del rechazo');
}

/** Autorización de dirección de la tesorería; `rootArgs` reemplaza los argumentos de la invocación autorizada. */
function withTreasuryAddressAuth(envelope: string, rootArgs?: xdr.ScVal[]): string {
  return rewriteTx(envelope, (tx) => {
    const entry = at(hostOperation(tx).auth(), 0);
    entry.credentials(xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({
      address: new Address(expected.treasury).toScAddress(), nonce: xdr.Int64.fromString('7'),
      signatureExpirationLedger: 500, signature: xdr.ScVal.scvVoid(),
    })));
    if (rootArgs) entry.rootInvocation().function().contractFn().args(rootArgs);
  });
}

const otherIndexArgs = (): xdr.ScVal[] => [nativeToScVal([0], { type: ['u32'] }), new Address(expected.treasury).toScVal()];

describe('checkSignedApprove', () => {
  it('acepta el XDR real firmado por la clave de control', () => {
    const check = checkSignedApprove(sign(APPROVE, control), expected);
    assert.deepEqual(check.ok ? 'ok' : check.detail, 'ok', 'XDR real de Trustless Work');
  });

  it('acepta una autorización de dirección de la tesorería con la misma invocación', () => {
    const check = checkSignedApprove(sign(withTreasuryAddressAuth(APPROVE), control), expected);
    assert.deepEqual(check.ok ? 'ok' : check.detail, 'ok', 'misma raíz que V4–V5');
  });

  it('rechaza una autorización cuya invocación raíz tiene otros argumentos (V6 idéntica a V5)', () => {
    const tampered = sign(withTreasuryAddressAuth(APPROVE, otherIndexArgs()), control);
    rejected(checkSignedApprove(tampered, expected), 'V6', /invocación autorizada distinta/);
  });

  it('rechaza un sobre sin firma', () => {
    rejected(checkSignedApprove(APPROVE, expected), 'V1', /firma/);
  });

  it('rechaza otro hito', () => {
    rejected(checkSignedApprove(sign(APPROVE, control), { ...expected, milestoneIndex: 0 }), 'V5', /argumentos/);
  });
});
