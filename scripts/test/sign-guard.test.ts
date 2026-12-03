import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { Account, Keypair, Memo, Networks, Operation, Transaction, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { SignGuardError, signChecked } from '../lib/sign-guard.ts';

const FIXTURES = new URL('../../packages/core/test/fixtures/', import.meta.url);
const FUND_XDR = readFileSync(new URL('fund.xdr', FIXTURES), 'utf8').trim();
const EXPECTED = JSON.parse(readFileSync(new URL('expected.json', FIXTURES), 'utf8')) as { contractId: string };
const NOW = 1_796_243_600;

function guardCode(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof SignGuardError) return error.code;
    throw error;
  }
  return 'FIRMADO';
}

function buildTx(signer: Keypair, contractId: string, opts?: { fee?: string; maxTime?: number; minTime?: number; memo?: Memo; fn?: string }) {
  return new TransactionBuilder(new Account(signer.publicKey(), '1'), {
    fee: opts?.fee ?? '100',
    networkPassphrase: Networks.TESTNET,
    timebounds: { minTime: opts?.minTime ?? 0, maxTime: opts?.maxTime ?? NOW + 60 },
    ...(opts?.memo ? { memo: opts.memo } : {}),
  }).addOperation(Operation.invokeContractFunction({ contract: contractId, function: opts?.fn ?? 'approve_milestones', args: [] })).build();
}

describe('signChecked (endurecimiento scripts/lib/sign-guard)', () => {
  it('acepta fund.xdr real con sub-invocación única de transferencia', () => {
    const parsed = TransactionBuilder.fromXDR(FUND_XDR, Networks.TESTNET) as Transaction;
    const signer = Keypair.random();
    const env = parsed.toEnvelope();
    env.v1().tx().sourceAccount(xdr.MuxedAccount.keyTypeEd25519(signer.rawPublicKey()));
    const signed = signChecked(env.toXDR('base64'), signer, EXPECTED.contractId, 'fund_escrow', NOW);
    assert.equal(TransactionBuilder.fromXDR(signed, Networks.TESTNET).signatures.length, 1, 'firma fund_escrow real');
  });

  it('rechaza FeeBumpTransaction, memo y ventanas de tiempo inválidas o lejanas', () => {
    const signer = Keypair.random();
    const inner = buildTx(signer, EXPECTED.contractId, { maxTime: NOW + 60 });
    inner.sign(signer);
    const bump = TransactionBuilder.buildFeeBumpTransaction(signer.publicKey(), '200', inner, Networks.TESTNET);
    assert.equal(guardCode(() => signChecked(bump.toXDR(), signer, EXPECTED.contractId, 'approve_milestones', NOW)), 'NOT_PLAIN_TX');

    const withMemo = buildTx(signer, EXPECTED.contractId, { maxTime: NOW + 60, memo: Memo.text('malicioso') });
    assert.equal(guardCode(() => signChecked(withMemo.toXDR(), signer, EXPECTED.contractId, 'approve_milestones', NOW)), 'BAD_HEADER');

    const expired = buildTx(signer, EXPECTED.contractId, { maxTime: NOW - 10 });
    assert.equal(guardCode(() => signChecked(expired.toXDR(), signer, EXPECTED.contractId, 'approve_milestones', NOW)), 'BAD_HEADER');

    const tooFar = buildTx(signer, EXPECTED.contractId, { maxTime: NOW + 1000 });
    assert.equal(guardCode(() => signChecked(tooFar.toXDR(), signer, EXPECTED.contractId, 'approve_milestones', NOW)), 'BAD_HEADER');

    const highFee = buildTx(signer, EXPECTED.contractId, { maxTime: NOW + 60, fee: '3000000' });
    assert.equal(guardCode(() => signChecked(highFee.toXDR(), signer, EXPECTED.contractId, 'approve_milestones', NOW)), 'BAD_HEADER');
  });

  it('rechaza función distinta de expectedFn y sub-invocaciones no autorizadas fuera de fund_escrow', () => {
    const signer = Keypair.random();
    const wrongFn = buildTx(signer, EXPECTED.contractId, { maxTime: NOW + 60, fn: 'fund_escrow' });
    assert.equal(guardCode(() => signChecked(wrongFn.toXDR(), signer, EXPECTED.contractId, 'approve_milestones', NOW)), 'WRONG_OPERATION');

    const parsed = TransactionBuilder.fromXDR(FUND_XDR, Networks.TESTNET) as Transaction;
    const env = parsed.toEnvelope();
    env.v1().tx().sourceAccount(xdr.MuxedAccount.keyTypeEd25519(signer.rawPublicKey()));
    const ic = env.v1().tx().operations()[0]?.body().invokeHostFunctionOp().hostFunction().invokeContract();
    ic?.functionName('approve_milestones');
    env.v1().tx().operations()[0]?.body().invokeHostFunctionOp().auth()[0]?.rootInvocation().function().contractFn().functionName('approve_milestones');
    assert.equal(guardCode(() => signChecked(env.toXDR('base64'), signer, EXPECTED.contractId, 'approve_milestones', NOW)), 'BAD_AUTH');
  });
});
