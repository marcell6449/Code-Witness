// §8 contra los XDR reales del ensayo del 2 dic (fixtures/rehearsal, escrow CDQNKDVH…JB5W): cada XDR real se acepta
// y una mutación por capa (V1–V6 y V10) se rechaza. Secuencia y reloj sintéticos: el XDR grabado ya venció (ver V2).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Keypair, Memo, nativeToScVal, Networks, Operation, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { guard } from '../src/xdr-call.ts';
import { checkSigned } from '../src/xdr-signed.ts';
import { checkSignedApprove, checkSignedEnvelope, checkTransaction, type XdrCheck, type XdrExpected } from '../src/index.ts';
import { at, hostOperation, plainTransaction, rewriteTx } from './fixtures.ts';
import { deployedTerms, readRehearsal, rehearsalApprove, rehearsalChain, rehearsalFund, rehearsalTreasury, REHEARSAL_CONTRACT } from './rehearsal-fixtures.ts';

const FUND = readRehearsal('fund.xdr');
const APPROVE = readRehearsal('approve-milestones-3.xdr');
const control = Keypair.random();
const fundExpected = (): XdrExpected => rehearsalFund(control.publicKey());
const approveExpected = (): XdrExpected => rehearsalApprove(control.publicKey());
const fund = (envelope: string, expected = fundExpected()): XdrCheck => checkTransaction(envelope, expected, rehearsalChain('fund.xdr'));
const approve = (envelope: string, expected = approveExpected()): XdrCheck => checkTransaction(envelope, expected, rehearsalChain('approve-milestones-3.xdr'));

function rejected(check: XdrCheck, layer: string): void {
  assert.equal(check.ok, false, 'se esperaba un rechazo');
  if (!check.ok) assert.equal(check.layer, layer, `capa del rechazo: ${check.detail}`);
}

const accepted = (check: XdrCheck): void => assert.deepEqual(check.ok ? 'ok' : `${check.layer}: ${check.detail}`, 'ok', 'XDR real del ensayo');

function sign(envelope: string, ...signers: Keypair[]): string {
  const tx = plainTransaction(envelope);
  signers.forEach((signer) => tx.sign(signer));
  return tx.toXDR();
}

describe('términos del ensayo (derivados del deploy.xdr)', () => {
  const escrow = deployedTerms();

  it('montos 0.3/0.3/0.4 y approvalsTarget 1/1/2 (§5)', () => {
    assert.deepEqual(escrow.milestones.map((m) => [m.amount, m.approvals.target]), [['0.3000000', 1], ['0.3000000', 1], ['0.4000000', 2]], 'plan de ensayo');
  });

  it('la tesorería de ensayo es approver y no es release signer', () => {
    const treasury = rehearsalTreasury(escrow);
    assert.ok(escrow.roles.approvers.includes(treasury) && !escrow.roles.releaseSigners.includes(treasury), 'roles de §5');
  });
});

describe('XDR reales del ensayo aceptados', () => {
  it('fund (V1–V6)', () => accepted(fund(FUND)));
  it('approve_milestones del hito 3 (V1–V6)', () => accepted(approve(APPROVE)));
  it('fund firmado por la clave de control (V10)', () => accepted(guard('V10', {}, () => checkSigned(FUND, sign(FUND, control), fundExpected()))));
  it('patrocinio: tx interna firmada por la clave de control', () => accepted(checkSignedEnvelope(sign(FUND, control), fundExpected(), rehearsalChain('fund.xdr'))));
  it('aprobación humana firmada (checkSignedApprove)', () => {
    const expected = { contractId: REHEARSAL_CONTRACT, treasury: rehearsalTreasury(deployedTerms()), controlPubkey: control.publicKey(), milestoneIndex: 2 };
    accepted(checkSignedApprove(sign(APPROVE, control), expected));
  });
});

describe('una mutación rechazada por capa', () => {
  it('V1: sobre ya firmado', () => rejected(fund(sign(FUND, Keypair.random())), 'V1'));

  it('V1: sobre fee-bump', () => {
    const inner = plainTransaction(sign(FUND, control));
    const bump = TransactionBuilder.buildFeeBumpTransaction(Keypair.random(), '1000', inner, Networks.TESTNET);
    rejected(fund(bump.toXDR()), 'V1');
  });

  it('V2: memo añadido', () => rejected(fund(rewriteTx(FUND, (tx) => tx.memo(Memo.text('x').toXDRObject()))), 'V2'));

  it('V2: secuencia que no es Horizon + 1', () => {
    rejected(checkTransaction(FUND, fundExpected(), { ...rehearsalChain('fund.xdr'), accountSequence: 1n }), 'V2');
  });

  it('V2: el XDR grabado ya venció con el reloj real', () => {
    rejected(checkTransaction(FUND, fundExpected(), { ...rehearsalChain('fund.xdr'), nowSeconds: Math.floor(Date.now() / 1000) }), 'V2');
  });

  it('V3: segunda operación', () => {
    const extra = Operation.bumpSequence({ bumpTo: '1' }).toXDR();
    rejected(fund(rewriteTx(FUND, (tx) => tx.operations([...tx.operations(), xdr.Operation.fromXDR(extra)]))), 'V3');
  });

  it('V4: otro contrato esperado', () => rejected(fund(FUND, { ...fundExpected(), contractId: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA' }), 'V4'));

  it('V5: approve de otro hito', () => rejected(approve(APPROVE, { ...rehearsalApprove(control.publicKey()), milestoneIndex: 1 }), 'V5'));

  it('V5: monto de fondeo distinto', () => rejected(fund(FUND, { ...rehearsalFund(control.publicKey()), amount: '1.0000001' }), 'V5'));

  it('V6: transferencia autorizada por otro monto', () => {
    const tampered = rewriteTx(FUND, (tx) => {
      const transfer = at(at(hostOperation(tx).auth(), 0).rootInvocation().subInvocations(), 0);
      transfer.function().contractFn().args()[2] = nativeToScVal(20_000_000n, { type: 'i128' });
    });
    rejected(fund(tampered), 'V6');
  });

  it('V10: cuerpo firmado distinto del revisado', () => {
    const changed = rewriteTx(FUND, (tx) => tx.fee(tx.fee() + 1));
    rejected(guard('V10', {}, () => checkSigned(FUND, sign(changed, control), fundExpected())), 'V10');
  });
});
