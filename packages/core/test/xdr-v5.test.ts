import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { checkTransaction, type FundExpected, type XdrExpected } from '../src/index.ts';
import { at, approveExpected, chainFor, fundExpected, readFixture } from './fixtures.ts';

const checkInvocation = (xdr: string, expected: XdrExpected) => checkTransaction(xdr, expected, chainFor(expected.action === 'fund' ? 'fund.xdr' : 'approve.xdr'));

const FUND = readFixture('fund.xdr');
const APPROVE = readFixture('approve.xdr');

function rejects(xdr: string, expected: XdrExpected, layer: string, detail: RegExp): void {
  const check = checkInvocation(xdr, expected);
  assert.ok(!check.ok, 'debía rechazarse');
  assert.equal(check.layer, layer, `capa del rechazo: ${check.detail}`);
  assert.match(check.detail, detail, 'motivo del rechazo');
}

type Mutation = [name: string, path: RegExp, mutate: (expected: FundExpected, other: string) => void];

const FUND_MUTATIONS: Mutation[] = [
  ['monto', /amount/, (e) => { e.amount = '1.0000001'; }],
  ['engagementId', /engagement_id/, (e) => { e.escrow.engagementId = 'otro'; }],
  ['título', /title/, (e) => { e.escrow.title = 'otro'; }],
  ['descripción', /description/, (e) => { e.escrow.description = 'otro'; }],
  ['platformFee', /platform_fee/, (e) => { e.escrow.platformFee = 1; }],
  ['receiverMemo', /receiver_memo/, (e) => { e.escrow.receiverMemo = 1; }],
  ['rol admin', /roles\.admin/, (e, o) => { e.escrow.roles.admin = o; }],
  ['rol platform', /roles\.platform/, (e, o) => { e.escrow.roles.platform = o; }],
  ['orden de approvers', /roles\.approvers/, (e) => { e.escrow.roles.approvers.reverse(); }],
  ['service provider', /roles\.service_providers/, (e, o) => { e.escrow.roles.serviceProviders = [o]; }],
  ['release signer añadido', /roles\.release_signers/, (e, o) => { e.escrow.roles.releaseSigners.push(o); }],
  ['resolutor', /roles\.dispute_resolvers/, (e, o) => { e.escrow.roles.disputeResolvers = [o]; }],
  ['observador añadido', /roles\.observers/, (e, o) => { e.escrow.roles.observers.push(o); }],
  ['hito eliminado', /milestones/, (e) => { e.escrow.milestones.pop(); }],
  ['monto del hito', /milestones\[0\]\.amount/, (e) => { at(e.escrow.milestones, 0).amount = '0.3000001'; }],
  ['receptor del hito', /milestones\[1\]\.receiver/, (e, o) => { at(e.escrow.milestones, 1).receiver = o; }],
  ['approvalsTarget', /milestones\[2\]\.approvals\.target/, (e) => { at(e.escrow.milestones, 2).approvals.target = 1; }],
  ['estado del hito', /milestones\[0\]\.status/, (e) => { at(e.escrow.milestones, 0).status = 'completed'; }],
  ['evidencia', /milestones\[0\]\.evidence/, (e) => { at(e.escrow.milestones, 0).evidence = 'ab'; }],
  ['hito liberado', /milestones\[0\]\.released/, (e) => { at(e.escrow.milestones, 0).released = true; }],
];

describe('V4 y V5 sobre XDR reales de Trustless Work', () => {
  it('acepta fund tal como lo construyó Trustless Work', () => {
    const check = checkInvocation(FUND, fundExpected());
    assert.deepEqual(check.ok ? 'ok' : check.detail, 'ok', 'el XDR real de fund debe aceptarse');
  });

  it('acepta approve_milestones real', () => {
    const check = checkInvocation(APPROVE, approveExpected());
    assert.deepEqual(check.ok ? 'ok' : check.detail, 'ok', 'el XDR real de approve debe aceptarse');
  });

  for (const [name, path, mutate] of FUND_MUTATIONS) {
    it(`rechaza fund si cambia: ${name}`, () => {
      const expected = fundExpected();
      mutate(expected, Keypair.random().publicKey());
      rejects(FUND, expected, 'V5', path);
    });
  }

  it('un firmante esperado distinto se detiene en V2 (el origen debe ser la tesorería)', () => {
    rejects(FUND, { ...fundExpected(), treasury: Keypair.random().publicKey() }, 'V2', /origen/);
  });

  it('rechaza una trustline esperada distinta del SAC de USDC fijado', () => {
    const expected = fundExpected();
    expected.usdcSac = expected.contractId;
    rejects(FUND, expected, 'V5', /trustline/);
  });

  it('rechaza approve de otro hito', () => {
    rejects(APPROVE, { ...approveExpected(), milestoneIndex: 0 }, 'V5', /milestoneIndexes/);
  });

  it('rechaza approve de un hito que no existe', () => {
    rejects(APPROVE, { ...approveExpected(), milestoneIndex: 9 }, 'V5', /no existe/);
  });

  it('rechaza otro contrato', () => {
    const expected = fundExpected();
    expected.contractId = expected.usdcSac;
    rejects(FUND, expected, 'V4', /contrato/);
  });

  it('rechaza fund presentado como approve', () => {
    rejects(FUND, { ...approveExpected(), treasury: fundExpected().treasury }, 'V2', /secuencia/);
  });

  it('rechaza un sobre que no se puede decodificar', () => {
    rejects('no-es-xdr', fundExpected(), 'V1', /no decodificable/);
  });
});
