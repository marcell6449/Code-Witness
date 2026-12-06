// createXdrGuard: lecturas propias (Horizon y RPC) inyectadas y el orden V1-V8, V10.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { escrowValue } from '../src/xdr-invocation.ts';
import { createXdrGuard, type RpcReader, type XdrCheck, type XdrExpected } from '../src/index.ts';
import { fundSimulation } from './events.ts';
import { WITHIN_LIFETIME_SECONDS, chainFor, fundExpected, plainTransaction, readFixture } from './fixtures.ts';

const FUND = readFixture('fund.xdr');
const SEQUENCE = String(chainFor('fund.xdr').accountSequence);
const control = Keypair.random();
const expected: XdrExpected = { ...fundExpected(), controlPubkey: control.publicKey() };

function rejected(result: XdrCheck, layer: string, detail: RegExp): void {
  assert.equal(result.ok, false, 'se esperaba un rechazo');
  if (result.ok) return;
  assert.equal(result.layer, layer, `capa del rechazo: ${result.detail}`);
  assert.match(result.detail, detail, 'motivo del rechazo');
}

const honestRpc: RpcReader = { readEscrow: async () => escrowValue(expected.escrow), simulate: async () => fundSimulation() };

function setup(options: { status?: number; body?: unknown; rpc?: Partial<RpcReader>; timeoutMs?: number } = {}) {
  const urls: string[] = [];
  const fake: typeof fetch = async (input) => {
    urls.push(String(input));
    return new Response(JSON.stringify(options.body ?? { sequence: SEQUENCE }), { status: options.status ?? 200 });
  };
  const rpc = { ...honestRpc, ...options.rpc };
  return { urls, guard: createXdrGuard({ fetch: fake, rpc, nowSeconds: () => WITHIN_LIFETIME_SECONDS, timeoutMs: options.timeoutMs }) };
}

describe('createXdrGuard.validateXdr', () => {
  it('acepta el XDR real con V1-V8 y consulta Horizon propio', async () => {
    const { urls, guard } = setup();
    const result = await guard.validateXdr(FUND, expected);
    assert.ok(result.ok, `XDR aceptado: ${result.ok ? '' : result.detail}`);
    assert.equal(result.summary.layers, 'V1-V8', 'capas aplicadas');
    assert.deepEqual(urls, [`${expected.horizonUrl}/accounts/${expected.treasury}`], 'consulta propia del navegador');
  });

  it('rechaza si Horizon falla', async () => {
    rejected(await setup({ status: 404, body: {} }).guard.validateXdr(FUND, expected), 'V2', /404/);
  });

  it('rechaza si Horizon devuelve una secuencia inválida', async () => {
    rejected(await setup({ body: { sequence: 12 } }).guard.validateXdr(FUND, expected), 'V2', /secuencia inválida/);
  });

  it('rechaza si la red no responde', async () => {
    const guard = createXdrGuard({ fetch: async () => { throw new Error('sin red'); }, rpc: honestRpc });
    rejected(await guard.validateXdr(FUND, expected), 'V2', /sin red/);
  });

  it('rechaza si no se puede leer el escrow', async () => {
    const rpc = { readEscrow: async () => { throw new Error('rpc caído'); } };
    rejected(await setup({ rpc }).guard.validateXdr(FUND, expected), 'V7', /rpc caído/);
  });

  it('rechaza si la lectura del escrow no responde a tiempo', async () => {
    const rpc = { readEscrow: () => new Promise<never>(() => undefined) };
    rejected(await setup({ rpc, timeoutMs: 20 }).guard.validateXdr(FUND, expected), 'V7', /sin respuesta/);
  });

  it('rechaza si la simulación falla', async () => {
    const rpc = { simulate: async () => ({ ...fundSimulation(), error: 'HostError' }) };
    rejected(await setup({ rpc }).guard.validateXdr(FUND, expected), 'V8', /HostError/);
  });

  it('no lee el estado on-chain si falla V1-V6', async () => {
    let reads = 0;
    const rpc = { readEscrow: async () => { reads += 1; return escrowValue(expected.escrow); } };
    rejected(await setup({ rpc }).guard.validateXdr(FUND, { ...expected, amount: '2.0000000' }), 'V5', /amount/);
    assert.equal(reads, 0, 'sin lecturas de V7');
  });
});

describe('createXdrGuard.validateSigned', () => {
  const signed = (() => { const tx = plainTransaction(FUND); tx.sign(control); return tx.toXDR(); })();

  it('acepta el firmado que corresponde al revisado', async () => {
    const result = await setup().guard.validateSigned(FUND, signed, expected);
    assert.ok(result.ok, `firmado aceptado: ${result.ok ? '' : result.detail}`);
    assert.equal(result.summary.layers, 'V1-V8, V10', 'capas aplicadas');
  });

  it('rechaza si el revisado ya no pasa V1-V8', async () => {
    rejected(await setup({ status: 500, body: {} }).guard.validateSigned(FUND, signed, expected), 'V2', /500/);
  });

  it('rechaza un firmado de otra clave', async () => {
    const other = plainTransaction(FUND);
    other.sign(Keypair.random());
    rejected(await setup().guard.validateSigned(FUND, other.toXDR(), expected), 'V10', /clave de control/);
  });
});
