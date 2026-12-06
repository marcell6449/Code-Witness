// XDR de approve-and-release antes de que lo firme AGENT en G5 (compuerta, §7). Fixtures: los XDR reales del
// ensayo del 2 dic (rehearsal/approve-and-release-1.xdr, hito 1 de 1 aprobación, y -3.xdr, hito 3 de 2).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Asset, Keypair, Memo, Operation, xdr } from '@stellar/stellar-sdk';
import { checkReleaseXdr, type ReleaseExpected } from '../src/index.ts';
import { scAddress, scU32, scVec } from '../src/xdr-call.ts';
import { at, hostOperation, plainTransaction, rewriteTx, TW_FEE_ACCOUNT } from './fixtures.ts';
import { readRehearsal, REHEARSAL_CONTRACT } from './rehearsal-fixtures.ts';

const RELEASE = readRehearsal('approve-and-release-1.xdr');
const AGENT = plainTransaction(RELEASE).source;
const maxTimeOf = (envelope: string): number => Number(plainTransaction(envelope).timeBounds?.maxTime);
const WITHIN_LIFETIME = maxTimeOf(RELEASE) - 60;

const expected = (overrides: Partial<ReleaseExpected> = {}): ReleaseExpected =>
  ({ contractId: REHEARSAL_CONTRACT, signer: AGENT, feeAccount: TW_FEE_ACCOUNT, milestoneIndex: 0, ...overrides });

function rejects(layer: string, envelope: string, wanted = expected(), now = WITHIN_LIFETIME): void {
  const check = checkReleaseXdr(envelope, wanted, now);
  assert.ok(!check.ok, 'debía rechazarse');
  assert.equal(check.layer, layer, `capa del rechazo: ${check.detail}`);
}

const invocation = (tx: xdr.Transaction): xdr.InvokeContractArgs => hostOperation(tx).hostFunction().invokeContract();
const rootOf = (tx: xdr.Transaction): xdr.SorobanAuthorizedInvocation => at(hostOperation(tx).auth(), 0).rootInvocation();

/** Cambia un argumento en la operación y en su autorización, para que solo falle la capa de argumentos. */
const withArg = (index: number, value: xdr.ScVal): string => rewriteTx(RELEASE, (tx) => {
  for (const call of [invocation(tx), rootOf(tx).function().contractFn()]) {
    const args = call.args();
    args[index] = value;
    call.args(args);
  }
});

const withOperation = (operation: xdr.Operation): string => rewriteTx(RELEASE, (tx) => { tx.operations([operation]); });

describe('XDR de approve-and-release', () => {
  it('acepta el XDR real de un hito de 1 aprobación', () => {
    const check = checkReleaseXdr(RELEASE, expected(), WITHIN_LIFETIME);
    assert.equal(check.ok ? 'ok' : check.detail, 'ok', 'XDR real del ensayo, hito 1');
  });

  it('acepta el XDR real del hito de 2 aprobaciones', () => {
    const envelope = readRehearsal('approve-and-release-3.xdr');
    const check = checkReleaseXdr(envelope, expected({ milestoneIndex: 2 }), maxTimeOf(envelope) - 60);
    assert.equal(check.ok ? 'ok' : check.detail, 'ok', 'XDR real del ensayo, hito 3');
  });

  it('rechaza un sobre ya firmado', () => {
    const tx = plainTransaction(RELEASE);
    tx.sign(Keypair.random());
    rejects('V1', tx.toXDR());
  });

  it('rechaza un texto que no es XDR', () => rejects('V1', 'no-es-xdr'));

  it('rechaza otro origen', () => rejects('V2', RELEASE, expected({ signer: Keypair.random().publicKey() })));

  it('rechaza un memo', () => rejects('V2', rewriteTx(RELEASE, (tx) => { tx.memo(Memo.text('x').toXDRObject()); })));

  it('rechaza un XDR vencido', () => rejects('V2', RELEASE, expected(), WITHIN_LIFETIME + 100_000));

  it('rechaza una comisión de inclusión sobre el tope', () => {
    rejects('V2', rewriteTx(RELEASE, (tx) => { tx.fee(tx.fee() + 1_000_000); }));
  });

  it('rechaza un pago de XLM en lugar de la liberación', () => {
    const payment = Operation.payment({ destination: Keypair.random().publicKey(), asset: Asset.native(), amount: '5000' });
    rejects('V3', withOperation(payment));
  });

  it('rechaza una segunda operación', () => {
    const extra = Operation.payment({ destination: Keypair.random().publicKey(), asset: Asset.native(), amount: '1' });
    rejects('V3', rewriteTx(RELEASE, (tx) => { tx.operations([at(tx.operations(), 0), extra]); }));
  });

  it('rechaza otro contrato', () => {
    rejects('V4', RELEASE, expected({ contractId: 'CCCUVPGCSROCGV7LXDYYWMLQZ5TG7ORMC3SFYWFJRG7IOLUAI6A4AHF5' }));
  });

  it('rechaza otra función del escrow', () => {
    rejects('V4', rewriteTx(RELEASE, (tx) => { invocation(tx).functionName('release_funds'); }));
  });

  it('rechaza otro hito', () => rejects('V5', RELEASE, expected({ milestoneIndex: 1 })));

  it('rechaza un hito de más', () => rejects('V5', withArg(2, scVec([scU32(0), scU32(1)]))));

  it('rechaza otra cuenta de comisión', () => rejects('V5', withArg(1, scAddress(Keypair.random().publicKey()))));

  it('rechaza otro firmante como argumento', () => rejects('V5', withArg(0, scAddress(Keypair.random().publicKey()))));

  it('rechaza un argumento de más', () => {
    rejects('V5', rewriteTx(RELEASE, (tx) => { invocation(tx).args([...invocation(tx).args(), scU32(1)]); }));
  });

  it('rechaza una operación sin autorización', () => {
    rejects('V6', rewriteTx(RELEASE, (tx) => { hostOperation(tx).auth([]); }));
  });

  it('rechaza una sub-invocación autorizada', () => {
    rejects('V6', rewriteTx(RELEASE, (tx) => {
      const nested = xdr.SorobanAuthorizedInvocation.fromXDR(rootOf(tx).toXDR());
      rootOf(tx).subInvocations([nested]);
    }));
  });
});
