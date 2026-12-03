import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import Fastify from 'fastify';
import type { TwOps } from '@code-witness/tw';
import { twRoutes } from '../src/tw/routes.ts';

const ESCROW = `C${'A'.repeat(55)}`;
const SIGNER = `G${'B'.repeat(55)}`;

function fakeOps(overrides: Partial<TwOps> = {}): TwOps {
  return {
    buildDeploy: async () => ({ unsignedXdr: 'deploy-xdr', contractId: ESCROW }),
    buildFund: async () => ({ unsignedXdr: 'fund-xdr' }),
    buildChangeStatus: async () => ({ unsignedXdr: 'status-xdr' }),
    buildApprove: async () => ({ unsignedXdr: 'approve-xdr' }),
    submitDeploy: async () => ({ hash: '0'.repeat(64), status: 'SUCCESS', contractId: ESCROW }),
    ...overrides,
  };
}

describe('rutas TW de apps/api', () => {
  it('fund/build valida entrada y devuelve unsignedXdr', async () => {
    const app = Fastify();
    const calls: unknown[] = [];
    await app.register(twRoutes({
      twOps: fakeOps({
        buildFund: async (id, signer, amount) => { calls.push({ id, signer, amount }); return { unsignedXdr: 'XDR_FUND' }; },
      }),
    }));
    const res = await app.inject({ method: 'POST', url: '/api/escrows/fund/build', payload: { escrowId: ESCROW, signer: SIGNER, amount: '1' } });
    assert.equal(res.statusCode, 200, 'HTTP 200 en fund/build');
    assert.deepEqual(res.json(), { unsignedXdr: 'XDR_FUND' }, 'devuelve unsignedXdr');
    assert.deepEqual(calls, [{ id: ESCROW, signer: SIGNER, amount: '1.0000000' }], 'normaliza monto a 7 decimales');
  });

  it('fund/build rechaza monto negativo o contrato inválido', async () => {
    const app = Fastify();
    await app.register(twRoutes({ twOps: fakeOps() }));
    const badAmount = await app.inject({ method: 'POST', url: '/api/escrows/fund/build', payload: { escrowId: ESCROW, signer: SIGNER, amount: '-1' } });
    assert.equal(badAmount.statusCode, 400, 'monto negativo rechazado');
    const badId = await app.inject({ method: 'POST', url: '/api/escrows/fund/build', payload: { escrowId: 'bad', signer: SIGNER, amount: '1' } });
    assert.equal(badId.statusCode, 400, 'contrato inválido rechazado');
    const numAmount = await app.inject({ method: 'POST', url: '/api/escrows/fund/build', payload: { escrowId: ESCROW, signer: SIGNER, amount: 1 } });
    assert.equal(numAmount.statusCode, 400, 'amount numérico rechazado');
    const zeroAmount = await app.inject({ method: 'POST', url: '/api/escrows/fund/build', payload: { escrowId: ESCROW, signer: SIGNER, amount: '0' } });
    assert.equal(zeroAmount.statusCode, 400, 'amount cero rechazado');
  });

  it('propaga TwError como 502 con código tipado', async () => {
    const { TwError } = await import('@code-witness/tw');
    const app = Fastify();
    await app.register(twRoutes({ twOps: fakeOps({ buildFund: async () => { throw new TwError('TW_TIMEOUT', 'tiempo agotado'); } }) }));
    const res = await app.inject({ method: 'POST', url: '/api/escrows/fund/build', payload: { escrowId: ESCROW, signer: SIGNER, amount: '1' } });
    assert.equal(res.statusCode, 502);
    assert.equal(res.json().error.code, 'TW_TIMEOUT');
  });

  it('approve/build valida índice entero no negativo y devuelve unsignedXdr', async () => {
    const app = Fastify();
    const calls: unknown[] = [];
    await app.register(twRoutes({
      twOps: fakeOps({
        buildApprove: async (id, signer, indexes) => { calls.push({ id, signer, indexes }); return { unsignedXdr: 'XDR_APP' }; },
      }),
    }));
    const ok = await app.inject({ method: 'POST', url: '/api/escrows/approve/build', payload: { escrowId: ESCROW, milestoneIndex: 2, signer: SIGNER } });
    assert.equal(ok.statusCode, 200, 'HTTP 200 en approve/build');
    assert.deepEqual(ok.json(), { unsignedXdr: 'XDR_APP' }, 'devuelve unsignedXdr');
    assert.deepEqual(calls, [{ id: ESCROW, signer: SIGNER, indexes: [2] }], 'envía [milestoneIndex]');

    const bad = await app.inject({ method: 'POST', url: '/api/escrows/approve/build', payload: { escrowId: ESCROW, milestoneIndex: -1, signer: SIGNER } });
    assert.equal(bad.statusCode, 400, 'índice negativo rechazado');
  });
});
