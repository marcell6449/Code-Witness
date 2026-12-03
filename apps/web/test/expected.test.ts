// Valores esperados del navegador: el escrow on-chain se compara con NEXT_PUBLIC_*; con ellos, el XDR real
// de TW pasa V1-V6 y cualquier cambio de rol, monto o receptor detiene la firma.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkTransaction } from '@code-witness/core/xdr-guard';
import { Networks, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import { WebConfigError } from '../src/lib/config.ts';
import { readEscrowConfig } from '../src/lib/escrow-config.ts';
import { ExpectedError, buildExpected, checkEscrow, sumAmounts } from '../src/lib/expected.ts';
import { HORIZON, WITHIN_LIFETIME_SECONDS, fixtureConfig, fixtureEnv, fixtureTreasury, readCoreFixture, recorded } from './web-fixtures.ts';

const input = (escrow = recorded().escrow) => ({ escrow, cfg: fixtureConfig(), treasury: fixtureTreasury(), latestLedger: 100, horizonUrl: HORIZON });

function chainFor(name: string) {
  const tx = TransactionBuilder.fromXDR(readCoreFixture(name), Networks.TESTNET);
  if (!(tx instanceof Transaction)) throw new Error('se esperaba una transacción simple');
  return { accountSequence: BigInt(tx.sequence) - 1n, nowSeconds: WITHIN_LIFETIME_SECONDS };
}

function mismatchesOf(task: () => unknown): string[] {
  try {
    task();
  } catch (error) {
    if (error instanceof ExpectedError) return error.mismatches;
    throw error;
  }
  return [];
}

describe('buildExpected con el XDR real de TW', () => {
  it('fund: los esperados del navegador aceptan fund.xdr en V1-V6', () => {
    const expected = buildExpected({ action: 'fund' }, input());
    assert.equal(expected.action === 'fund' ? expected.amount : '', '1.0000000', 'suma 0.3 + 0.3 + 0.4');
    const check = checkTransaction(readCoreFixture('fund.xdr'), expected, chainFor('fund.xdr'));
    assert.ok(check.ok, check.ok ? '' : `${check.layer}: ${check.detail}`);
  });

  it('approve: el hito 3 acepta approve.xdr y otro hito lo rechaza en V5', () => {
    const ok = checkTransaction(readCoreFixture('approve.xdr'), buildExpected({ action: 'approve', milestoneIndex: 2 }, input()), chainFor('approve.xdr'));
    assert.ok(ok.ok, ok.ok ? '' : `${ok.layer}: ${ok.detail}`);
    const other = checkTransaction(readCoreFixture('approve.xdr'), buildExpected({ action: 'approve', milestoneIndex: 0 }, input()), chainFor('approve.xdr'));
    assert.equal(other.ok, false, 'otro hito no pasa');
  });
});

describe('checkEscrow contra NEXT_PUBLIC_*', () => {
  it('el escrow grabado coincide con la configuración', () => {
    assert.deepEqual(mismatchesOf(() => checkEscrow(recorded().escrow, fixtureConfig(), recorded().treasury)), []);
  });

  it('otra tesorería como aprobador → roles.approvers', () => {
    assert.deepEqual(mismatchesOf(() => checkEscrow(recorded().escrow, fixtureConfig(), recorded().agent)), ['roles.approvers']);
  });

  it('receptor, monto y approvalsTarget alterados se nombran uno por uno', () => {
    const escrow = structuredClone(recorded().escrow);
    const [first, , third] = escrow.milestones;
    if (!first || !third) throw new Error('fixture sin hitos');
    first.receiver = recorded().agent;
    first.amount = '9.0000000';
    third.approvals.target = 1;
    assert.deepEqual(mismatchesOf(() => checkEscrow(escrow, fixtureConfig(), recorded().treasury)), ['hito 0: monto', 'hito 0: receptor', 'hito 2: approvalsTarget']);
  });

  it('platform_fee, trustline y número de hitos', () => {
    const escrow = { ...structuredClone(recorded().escrow), platformFee: 1, trustlineContract: recorded().contractId };
    escrow.milestones.pop();
    assert.deepEqual(mismatchesOf(() => checkEscrow(escrow, fixtureConfig(), recorded().treasury)), ['número de hitos', 'platform_fee', 'trustline']);
  });

  it('buildExpected no construye nada si el escrow no coincide', () => {
    const escrow = { ...structuredClone(recorded().escrow), platformFee: 5 };
    assert.throws(() => buildExpected({ action: 'fund' }, input(escrow)), ExpectedError);
  });
});

describe('readEscrowConfig', () => {
  it('escala final: 3/3/4', () => {
    assert.deepEqual(readEscrowConfig({ ...fixtureEnv(), NEXT_PUBLIC_DEMO_SCALE: 'final' }).amounts, ['3.0000000', '3.0000000', '4.0000000']);
    assert.equal(sumAmounts(['3.0000000', '3.0000000', '4.0000000']), '10.0000000');
  });

  for (const [name, value] of [['NEXT_PUBLIC_ESCROW_CONTRACT_ID', 'GABC'], ['NEXT_PUBLIC_SKILL_POLICY_HASH', 'xyz'], ['NEXT_PUBLIC_DEMO_SCALE', 'grande'], ['NEXT_PUBLIC_STELLAR_RPC_URL', 'http://rpc'], ['NEXT_PUBLIC_AGENT_PUBKEY', '']] as const) {
    it(`rechaza ${name}=${value || '(vacía)'}`, () => {
      assert.throws(() => readEscrowConfig({ ...fixtureEnv(), [name]: value }), (e: unknown) => e instanceof WebConfigError && e.variable === name);
    });
  }
});
