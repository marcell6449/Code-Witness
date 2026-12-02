import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Keypair, Networks, TransactionBuilder } from '@stellar/stellar-sdk';
import { checkResolveXdr, type ResolveExpected } from '../src/index.ts';
import { at, readFixture, recorded, resolveExpected, WITHIN_LIFETIME_SECONDS } from './fixtures.ts';

const RESOLVE = readFixture('resolve-dispute.xdr');

function rejects(expected: ResolveExpected, layer: string, xdr = RESOLVE, now = WITHIN_LIFETIME_SECONDS): void {
  const check = checkResolveXdr(xdr, expected, now);
  assert.ok(!check.ok, 'debía rechazarse');
  assert.equal(check.layer, layer, `capa del rechazo: ${check.detail}`);
}

describe('XDR de resolve-dispute', () => {
  it('acepta el XDR real', () => {
    const check = checkResolveXdr(RESOLVE, resolveExpected(), WITHIN_LIFETIME_SECONDS);
    assert.deepEqual(check.ok ? 'ok' : check.detail, 'ok', 'XDR real de Trustless Work');
  });

  it('rechaza otra distribución', () => {
    const expected = resolveExpected();
    at(expected.distributions, 0).amount = '0.2000000';
    at(expected.distributions, 1).amount = '0.1000000';
    rejects(expected, 'V5');
  });

  it('rechaza un destinatario distinto', () => {
    const expected = resolveExpected();
    at(expected.distributions, 1).address = recorded().agent;
    rejects(expected, 'V5');
  });

  it('rechaza otra cuenta de comisión', () => {
    rejects({ ...resolveExpected(), feeAccount: recorded().agent }, 'V5');
  });

  it('rechaza otro hito', () => {
    rejects({ ...resolveExpected(), milestoneIndex: 0 }, 'V5');
  });

  it('rechaza una comisión sobre el tope', () => {
    rejects({ ...resolveExpected(), maxFeeStroops: 100 }, 'V2');
  });

  it('rechaza un XDR vencido', () => {
    rejects(resolveExpected(), 'V2', RESOLVE, WITHIN_LIFETIME_SECONDS + 100_000);
  });

  it('rechaza un sobre ya firmado', () => {
    const tx = TransactionBuilder.fromXDR(RESOLVE, Networks.TESTNET);
    tx.sign(Keypair.random());
    rejects(resolveExpected(), 'V1', tx.toXDR());
  });
});
