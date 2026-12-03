// V7–V8 (E9) contra el RPC y Horizon públicos de testnet, sin API key. Opt-in: LIVE_RPC=1 (si no, se omite).
// Usa el escrow del ensayo (CDQNKDVH…JB5W), que ya terminó su ciclo el 2 dic. Solo lee y simula: no firma ni envía.
// Los XDR grabados de TW ya vencieron y el escrow cambió de estado: su simulación debe fallar (fail-closed). El caso
// feliz V1–V8 usa un fund_escrow de 1 stroop construido aquí, NO por Trustless Work (ver docs/v7-v8-live.md).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Account, Address, Contract, nativeToScVal, Networks, scValToNative, TransactionBuilder, rpc, xdr } from '@stellar/stellar-sdk';
import { createRpcReader, createXdrGuard, type EscrowTerms, type FundExpected, type XdrCheck } from '../src/index.ts';
import { guard, parseCall } from '../src/xdr-call.ts';
import { checkSimulation } from '../src/xdr-simulation.ts';
import { checkEscrowState } from '../src/xdr-state.ts';
import { deployedTerms, readRehearsal, rehearsalApprove, rehearsalFund, rehearsalTreasury, termsFromNative } from './rehearsal-fixtures.ts';

const LIVE = process.env['LIVE_RPC'] === '1';
const NETWORK_TIMEOUT_MS = 60_000;
const ONE_STROOP = '0.0000001';
const reader = createRpcReader();
const treasury = rehearsalTreasury(deployedTerms());

function rejected(check: XdrCheck, layer: string, detail: RegExp): void {
  assert.equal(check.ok, false, 'se esperaba un rechazo');
  if (check.ok) return;
  assert.equal(check.layer, layer, `capa del rechazo: ${check.detail}`);
  assert.match(check.detail, detail, 'motivo del rechazo');
}

/** Lo que V7 exige para approve: roles, receptores, montos y approvalsTarget (lo demás cambia con el ciclo). */
const fixedTerms = (escrow: EscrowTerms) => ({
  roles: escrow.roles, milestones: escrow.milestones.map((m) => [m.amount, m.receiver, m.approvals.target]),
});

async function horizonSequence(account: string, horizonUrl: string): Promise<string> {
  const response = await fetch(`${horizonUrl}/accounts/${account}`, { signal: AbortSignal.timeout(NETWORK_TIMEOUT_MS) });
  const body = await response.json() as { sequence?: unknown };
  if (typeof body.sequence !== 'string') throw new Error('Horizon no devolvió la secuencia');
  return body.sequence;
}

/** fund_escrow de 1 stroop desde la tesorería con el escrow tal como está on-chain, ensamblado con la simulación real. */
async function freshFund(expected: FundExpected, onchain: xdr.ScVal): Promise<string> {
  const source = new Account(expected.treasury, await horizonSequence(expected.treasury, expected.horizonUrl));
  const call = new Contract(expected.contractId).call('fund_escrow', new Address(expected.treasury).toScVal(), onchain, nativeToScVal(1n, { type: 'i128' }));
  const tx = new TransactionBuilder(source, { fee: '100', networkPassphrase: Networks.TESTNET }).addOperation(call).setTimeout(120).build();
  const simulation = await new rpc.Server(expected.rpcUrl).simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(simulation)) throw new Error('la simulación del fund fresco falló');
  return rpc.assembleTransaction(tx, simulation).build().toXDR();
}

describe('V7–V8 con RPC real de testnet (LIVE_RPC=1)', { skip: LIVE ? false : 'definir LIVE_RPC=1 para usar la red', timeout: NETWORK_TIMEOUT_MS * 3 }, () => {
  it('V7: lee el escrow real y conserva roles, receptores, montos y approvalsTarget del deploy', async () => {
    const onchain = termsFromNative(scValToNative(await reader.readEscrow(rehearsalFund(treasury))));
    assert.deepEqual(fixedTerms(onchain), fixedTerms(deployedTerms()), 'el estado on-chain coincide con lo desplegado');
  });

  it('V7: rechaza aprobar el hito 3, que on-chain ya está liberado', async () => {
    const expected = rehearsalApprove(treasury);
    const onchain = await reader.readEscrow(expected);
    rejected(guard('V7', {}, () => checkEscrowState(onchain, expected)), 'V7', /ya fue liberado/);
  });

  it('V8: la simulación real del fund grabado falla y se rechaza (el escrow ya no es el del XDR)', async () => {
    const envelope = readRehearsal('fund.xdr');
    const simulation = await reader.simulate(envelope, rehearsalFund(treasury));
    rejected(guard('V8', {}, () => checkSimulation(parseCall(envelope), simulation, rehearsalFund(treasury))), 'V8', /la simulación falló/);
  });

  it('V8: la simulación real del approve grabado falla y se rechaza', async () => {
    const envelope = readRehearsal('approve-milestones-3.xdr');
    const simulation = await reader.simulate(envelope, rehearsalApprove(treasury));
    rejected(guard('V8', {}, () => checkSimulation(parseCall(envelope), simulation, rehearsalApprove(treasury))), 'V8', /la simulación falló/);
  });

  it('V1–V8: el guard completo acepta un fund fresco con Horizon y RPC reales', async () => {
    const base = rehearsalFund(treasury);
    const onchain = await reader.readEscrow(base);
    const expected: FundExpected = { ...base, escrow: termsFromNative(scValToNative(onchain)), amount: ONE_STROOP };
    const check = await createXdrGuard().validateXdr(await freshFund(expected, onchain), expected);
    assert.deepEqual(check.ok ? check.summary['layers'] : `${check.layer}: ${check.detail}`, 'V1-V8', 'todas las capas con red real');
  });

  it('V1–V8: el mismo fund fresco se rechaza si se espera otro monto', async () => {
    const base = rehearsalFund(treasury);
    const onchain = await reader.readEscrow(base);
    const expected: FundExpected = { ...base, escrow: termsFromNative(scValToNative(onchain)), amount: ONE_STROOP };
    rejected(await createXdrGuard().validateXdr(await freshFund(expected, onchain), { ...expected, amount: '0.0000002' }), 'V5', /amount|monto/);
  });
});
