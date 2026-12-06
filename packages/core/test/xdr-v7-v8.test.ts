// V7 (estado on-chain) y V8 (simulación y footprint) sobre los XDR reales y eventos como los del ensayo.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Address, Keypair, StrKey, xdr } from '@stellar/stellar-sdk';
import { parseCall } from '../src/xdr-call.ts';
import { escrowValue } from '../src/xdr-invocation.ts';
import { checkFootprint, checkSimulation, type SimulationView } from '../src/xdr-simulation.ts';
import { checkEscrowState } from '../src/xdr-state.ts';
import { guard } from '../src/xdr-call.ts';
import type { EscrowTerms, XdrCheck, XdrExpected } from '../src/index.ts';
import { FUND_STROOPS, addr, escrowEvent, fundSimulation, sym, transfer } from './events.ts';
import { approveExpected, at, fundExpected, readFixture, rewriteTx } from './fixtures.ts';

const FUND = readFixture('fund.xdr');
const APPROVE = readFixture('approve.xdr');
const FOREIGN = StrKey.encodeContract(Buffer.alloc(32, 9));

function rejected(result: XdrCheck, layer: string, detail: RegExp): void {
  assert.equal(result.ok, false, 'se esperaba un rechazo');
  if (result.ok) return;
  assert.equal(result.layer, layer, `capa del rechazo: ${result.detail}`);
  assert.match(result.detail, detail, 'motivo del rechazo');
}

const run = (checks: () => void): XdrCheck => guard('V7', {}, checks);

function changedEscrow(change: (escrow: EscrowTerms) => void): xdr.ScVal {
  const escrow = structuredClone(fundExpected().escrow);
  change(escrow);
  return escrowValue(escrow);
}

const stateOf = (onchain: xdr.ScVal, expected: XdrExpected) => run(() => checkEscrowState(onchain, expected));
const milestone = (escrow: EscrowTerms, index: number) => at(escrow.milestones, index);

describe('V7 estado on-chain', () => {
  const onchain = escrowValue(fundExpected().escrow);

  it('acepta el escrow esperado para fund y approve', () => {
    assert.ok(stateOf(onchain, fundExpected()).ok, 'fund');
    assert.ok(stateOf(onchain, approveExpected()).ok, 'approve');
  });

  it('fund rechaza cualquier diferencia del escrow', () => {
    rejected(stateOf(changedEscrow((e) => { e.title = 'otro'; }), fundExpected()), 'V7', /escrow on-chain distinto.*title/);
  });

  it('approve rechaza roles distintos', () => {
    rejected(stateOf(changedEscrow((e) => { e.roles.releaseSigners = [Keypair.random().publicKey()]; }), approveExpected()), 'V7', /roles/);
  });

  it('approve rechaza otro receptor', () => {
    const changed = changedEscrow((e) => { milestone(e, 0).receiver = Keypair.random().publicKey(); });
    rejected(stateOf(changed, approveExpected()), 'V7', /milestones\[0\]\.receiver/);
  });

  it('approve rechaza otro monto', () => {
    rejected(stateOf(changedEscrow((e) => { milestone(e, 1).amount = '9.0000000'; }), approveExpected()), 'V7', /milestones\[1\]\.amount/);
  });

  it('approve rechaza otro approvalsTarget', () => {
    const changed = changedEscrow((e) => { milestone(e, 2).approvals.target = 1; });
    rejected(stateOf(changed, approveExpected()), 'V7', /approvals\.target/);
  });

  it('approve rechaza un hito disputado', () => {
    rejected(stateOf(changedEscrow((e) => { milestone(e, 2).dispute.isDisputed = true; }), approveExpected()), 'V7', /disputado/);
  });

  it('approve rechaza un hito liberado', () => {
    rejected(stateOf(changedEscrow((e) => { milestone(e, 2).released = true; }), approveExpected()), 'V7', /liberado/);
  });

  it('approve rechaza un número de hitos distinto', () => {
    rejected(stateOf(changedEscrow((e) => { e.milestones.pop(); }), approveExpected()), 'V7', /número de hitos/);
  });

  it('rechaza una respuesta que no es estructura', () => {
    rejected(stateOf(xdr.ScVal.scvVoid(), approveExpected()), 'V7', /estructura/);
  });
});

const simulate = (envelope: string, simulation: SimulationView, expected: XdrExpected) =>
  run(() => checkSimulation(parseCall(envelope), simulation, expected));

describe('V8 simulación', () => {
  const { treasury, contractId } = fundExpected();

  it('acepta fund con una transferencia exacta y tw_fund', () => {
    assert.ok(simulate(FUND, fundSimulation(), fundExpected()).ok, 'fund');
  });

  it('acepta approve con solo tw_ms_approve', () => {
    assert.ok(simulate(APPROVE, { auth: [], events: [escrowEvent('tw_ms_approve')] }, approveExpected()).ok, 'approve');
  });

  it('rechaza una simulación con error', () => {
    rejected(simulate(FUND, { ...fundSimulation(), error: 'HostError' }, fundExpected()), 'V8', /falló: HostError/);
  });

  it('rechaza una transferencia de otro monto', () => {
    const events = [transfer(treasury, contractId, FUND_STROOPS + 1n), escrowEvent('tw_fund')];
    rejected(simulate(FUND, fundSimulation(events), fundExpected()), 'V8', /monto esperado/);
  });

  it('rechaza una transferencia hacia otro destino', () => {
    const events = [transfer(treasury, Keypair.random().publicKey(), FUND_STROOPS), escrowEvent('tw_fund')];
    rejected(simulate(FUND, fundSimulation(events), fundExpected()), 'V8', /de la tesorería al escrow/);
  });

  it('rechaza un segundo movimiento de USDC', () => {
    const events = [...fundSimulation().events, transfer(treasury, contractId, 1n)];
    rejected(simulate(FUND, fundSimulation(events), fundExpected()), 'V8', /movimientos de USDC inesperados: 2/);
  });

  it('rechaza USDC movido por approve', () => {
    const events = [transfer(treasury, contractId, 1n), escrowEvent('tw_ms_approve')];
    rejected(simulate(APPROVE, { auth: [], events }, approveExpected()), 'V8', /movimientos de USDC inesperados: 1/);
  });

  it('rechaza eventos de contratos ajenos', () => {
    const events = [...fundSimulation().events, escrowEvent('tw_fund', FOREIGN)];
    rejected(simulate(FUND, fundSimulation(events), fundExpected()), 'V8', /contratos ajenos/);
  });

  it('rechaza otro evento del escrow', () => {
    const events = [transfer(treasury, contractId, FUND_STROOPS), escrowEvent('tw_release')];
    rejected(simulate(FUND, fundSimulation(events), fundExpected()), 'V8', /eventos del escrow inesperados: tw_release/);
  });

  it('ignora eventos de llamadas fallidas o diagnósticos', () => {
    const failed = transfer(treasury, contractId, 1n);
    failed.inSuccessfulContractCall(false);
    assert.ok(simulate(FUND, fundSimulation([...fundSimulation().events, failed]), fundExpected()).ok, 'evento fuera de llamada exitosa');
  });

  it('acepta autorizaciones simuladas idénticas', () => {
    const auth = parseCall(FUND).auth;
    assert.ok(simulate(FUND, { ...fundSimulation(), auth }, fundExpected()).ok, 'mismas autorizaciones');
  });

  it('rechaza autorizaciones simuladas distintas', () => {
    const auth = parseCall(APPROVE).auth;
    rejected(simulate(FUND, { ...fundSimulation(), auth }, fundExpected()), 'V8', /invocación autorizada distinta/);
  });
});

function withWritable(envelope: string, key: xdr.LedgerKey): string {
  return rewriteTx(envelope, (tx) => {
    tx.ext().sorobanData().resources().footprint().readWrite().push(key);
  });
}

const dataKey = (contract: string, key: xdr.ScVal) => xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
  contract: new Address(contract).toScAddress(), key, durability: xdr.ContractDataDurability.persistent(),
}));

const footprint = (envelope: string, expected: XdrExpected) => run(() => checkFootprint(parseCall(envelope), expected));

describe('V8 footprint de escritura', () => {
  it('acepta el footprint real de fund y approve', () => {
    assert.ok(footprint(FUND, fundExpected()).ok, 'fund');
    assert.ok(footprint(APPROVE, approveExpected()).ok, 'approve');
  });

  it('rechaza escribir en un contrato ajeno', () => {
    rejected(footprint(withWritable(FUND, dataKey(FOREIGN, sym('X'))), fundExpected()), 'V8', /entrada ajena: contractData/);
  });

  it('rechaza escribir otro saldo del SAC de USDC', () => {
    const other = xdr.ScVal.scvVec([sym('Balance'), addr(Keypair.random().publicKey())]);
    rejected(footprint(withWritable(FUND, dataKey(fundExpected().usdcSac, other)), fundExpected()), 'V8', /entrada ajena/);
  });

  it('rechaza escribir una cuenta', () => {
    const account = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.random().xdrAccountId() }));
    rejected(footprint(withWritable(FUND, account), fundExpected()), 'V8', /entrada ajena: account/);
  });

  it('approve rechaza escribir el saldo del escrow', () => {
    const balance = xdr.ScVal.scvVec([sym('Balance'), addr(approveExpected().contractId)]);
    rejected(footprint(withWritable(APPROVE, dataKey(approveExpected().usdcSac, balance)), approveExpected()), 'V8', /entrada ajena/);
  });
});
