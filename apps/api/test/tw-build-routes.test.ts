// POST /api/escrows/fund/build y /approve/build: cuerpo estricto y unsignedXdr de TW sin tocar.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { TwError } from '@code-witness/tw';
import { buildServer } from '../src/server.ts';
import { buildRoutes, type BuildDeps } from '../src/tw/routes.ts';
import { readCoreFixture, recorded } from './sponsor-fixtures.ts';

const FUND = readCoreFixture('fund.xdr');
const APPROVE = readCoreFixture('approve.xdr');
const { contractId, treasury } = recorded();

interface Call { kind: string; args: unknown[] }

function deps(calls: Call[], fail = false): BuildDeps {
  return {
    buildFund: async (...args) => { calls.push({ kind: 'fund', args }); if (fail) throw new TwError('TW_HTTP_ERROR', 'HTTP 500'); return { unsignedXdr: FUND }; },
    buildApprove: async (...args) => { calls.push({ kind: 'approve', args }); return { unsignedXdr: APPROVE }; },
  };
}

async function post(url: string, payload: Record<string, unknown>, calls: Call[] = [], fail = false) {
  const app = await buildServer({ routes: [buildRoutes(deps(calls, fail))], logger: false });
  const response = await app.inject({ method: 'POST', url, payload });
  await app.close();
  return { status: response.statusCode, body: response.json() as { unsignedXdr?: string; error?: { code: string } } };
}

describe('POST /api/escrows/fund/build', () => {
  it('devuelve el unsignedXdr de TW con contrato, firmante y monto pedidos', async () => {
    const calls: Call[] = [];
    const { status, body } = await post('/api/escrows/fund/build', { escrowId: contractId, signer: treasury, amount: '1.0000000' }, calls);
    assert.equal(status, 200);
    assert.equal(body.unsignedXdr, FUND);
    assert.deepEqual(calls, [{ kind: 'fund', args: [contractId, treasury, '1.0000000'] }]);
  });

  it('rechaza un monto negativo o con exponente', async () => {
    for (const amount of ['-1', '1e3', '1.00000001']) {
      const { status } = await post('/api/escrows/fund/build', { escrowId: contractId, signer: treasury, amount });
      assert.equal(status, 400, amount);
    }
  });

  it('rechaza campos extra', async () => {
    const { status } = await post('/api/escrows/fund/build', { escrowId: contractId, signer: treasury, amount: '1', receiver: treasury });
    assert.equal(status, 400);
  });

  it('un error de TW es UPSTREAM_UNAVAILABLE', async () => {
    const { status, body } = await post('/api/escrows/fund/build', { escrowId: contractId, signer: treasury, amount: '1' }, [], true);
    assert.equal(status, 502);
    assert.equal(body.error?.code, 'UPSTREAM_UNAVAILABLE');
  });
});

describe('POST /api/escrows/approve/build', () => {
  it('pide approve-milestones con un solo índice', async () => {
    const calls: Call[] = [];
    const { status, body } = await post('/api/escrows/approve/build', { escrowId: contractId, milestoneIndex: 2, signer: treasury }, calls);
    assert.equal(status, 200);
    assert.equal(body.unsignedXdr, APPROVE);
    assert.deepEqual(calls, [{ kind: 'approve', args: [contractId, treasury, [2]] }]);
  });

  it('rechaza un índice fuera de rango o no entero', async () => {
    for (const milestoneIndex of [-1, 5, 1.5, '2']) {
      const { status } = await post('/api/escrows/approve/build', { escrowId: contractId, milestoneIndex, signer: treasury });
      assert.equal(status, 400, String(milestoneIndex));
    }
  });
});
