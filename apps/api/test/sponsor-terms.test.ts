// El escrow leído on-chain se convierte en los términos esperados de xdr-guard; cualquier forma rara falla cerrado.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { decodeEscrowTerms, fundAmount } from '../src/sponsor/escrow-terms.ts';
import { SponsorError } from '../src/sponsor/errors.ts';
import { escrowArg, readCoreFixture, recorded } from './sponsor-fixtures.ts';

const FUND = readCoreFixture('fund.xdr');

function expectCode(task: () => unknown, code: string): void {
  assert.throws(task, (error: unknown) => error instanceof SponsorError && error.code === code, `se esperaba ${code}`);
}

describe('decodeEscrowTerms', () => {
  it('decodifica la estructura real de TW igual que los términos grabados', () => {
    assert.deepEqual(decodeEscrowTerms(escrowArg(FUND)), recorded().escrow, 'mismos roles, hitos, montos y trustline');
  });

  it('rechaza un valor que no es una estructura', () => {
    expectCode(() => decodeEscrowTerms(xdr.ScVal.scvU32(1)), 'ESCROW_UNREADABLE');
  });

  it('rechaza una estructura sin roles', () => {
    expectCode(() => decodeEscrowTerms(nativeToScVal({ title: 'x' })), 'ESCROW_UNREADABLE');
  });

  it('rechaza una dirección que no es G…', () => {
    const map = escrowArg(FUND).map() ?? [];
    const roles = map.find((entry) => entry.key().sym().toString() === 'roles');
    roles?.val().map()?.find((e) => e.key().sym().toString() === 'admin')?.val(nativeToScVal('no-es-cuenta'));
    expectCode(() => decodeEscrowTerms(xdr.ScVal.scvMap(map)), 'ESCROW_UNREADABLE');
  });
});

describe('fundAmount', () => {
  it('suma los hitos en stroops: 0.3 + 0.3 + 0.4 = 1', () => {
    assert.equal(fundAmount(recorded().escrow), recorded().amount);
  });

  it('rechaza un escrow sin hitos', () => {
    expectCode(() => fundAmount({ ...recorded().escrow, milestones: [] }), 'ESCROW_UNREADABLE');
  });
});
