// Orden del flujo de firma (CLAUDE.md §8): sin V1-V8 no hay V9; sin confirmación no se firma; sin V10 no se
// envía; el envío va a sponsor-and-submit con el XDR firmado. La guardia es un doble: xdr-guard se prueba en core.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { XdrCheck, XdrExpected, XdrGuard } from '@code-witness/core/xdr-types';
import type { SponsorBody } from '../src/lib/api-client.ts';
import { buildExpected } from '../src/lib/expected.ts';
import { FlowError, prepare, send, type FlowDeps } from '../src/lib/sign-flow.ts';
import { HORIZON, fixtureConfig, fixtureTreasury, readCoreFixture, recorded } from './web-fixtures.ts';

const FUND = readCoreFixture('fund.xdr');
const OK: XdrCheck = { ok: true, summary: { action: 'fund', amount: '1.0000000' } };

interface Log { events: string[]; sponsored: SponsorBody[] }

function deps(log: Log, unsigned: XdrCheck = OK, signed: XdrCheck = OK): FlowDeps {
  const guard: XdrGuard = {
    validateXdr: async () => { log.events.push('V1-V8'); return unsigned; },
    validateSigned: async () => { log.events.push('V10'); return signed; },
  };
  return {
    guard,
    api: {
      buildFund: async () => { log.events.push('build'); return FUND; },
      buildApprove: async () => { log.events.push('build'); return FUND; },
      sponsor: async (body) => { log.events.push('sponsor'); log.sponsored.push(body); return { hash: 'h', status: 'SUCCESS' }; },
    },
  };
}

const expected = (): XdrExpected => buildExpected({ action: 'fund' }, { escrow: recorded().escrow, cfg: fixtureConfig(), treasury: fixtureTreasury(), latestLedger: 1, horizonUrl: HORIZON });
const signer = (log: Log) => async (xdr: string) => { log.events.push('firma'); return `${xdr}+firma`; };

describe('flujo de firma', () => {
  it('build → V1-V8 → V9 confirmado → firma → V10 → sponsor', async () => {
    const log: Log = { events: [], sponsored: [] };
    const review = await prepare(expected(), deps(log));
    assert.equal(review.shown['función'], 'fund_escrow');
    const result = await send(review, true, signer(log), deps(log));
    assert.equal(result.status, 'SUCCESS');
    assert.deepEqual(log.events, ['build', 'V1-V8', 'firma', 'V10', 'sponsor']);
    assert.deepEqual(log.sponsored, [{ action: 'fund', escrowId: recorded().contractId, signedXdr: `${FUND}+firma` }]);
  });

  it('un rechazo de V1-V8 no llega a V9', async () => {
    const log: Log = { events: [], sponsored: [] };
    await assert.rejects(prepare(expected(), deps(log, { ok: false, layer: 'V5', detail: 'monto' })), (e: unknown) => e instanceof FlowError && e.layer === 'V5');
    assert.deepEqual(log.events, ['build', 'V1-V8']);
  });

  it('sin confirmación (V9) no se firma ni se envía', async () => {
    const log: Log = { events: [], sponsored: [] };
    const review = await prepare(expected(), deps(log));
    await assert.rejects(send(review, false, signer(log), deps(log)), (e: unknown) => e instanceof FlowError && e.layer === 'V9');
    assert.deepEqual(log.events, ['build', 'V1-V8']);
  });

  it('un rechazo de V10 tras firmar no envía', async () => {
    const log: Log = { events: [], sponsored: [] };
    const flow = deps(log, OK, { ok: false, layer: 'V10', detail: 'el cuerpo firmado no es el revisado' });
    const review = await prepare(expected(), flow);
    await assert.rejects(send(review, true, signer(log), flow), (e: unknown) => e instanceof FlowError && e.layer === 'V10');
    assert.equal(log.sponsored.length, 0, 'nada enviado');
  });

  it('approve envía el hito del botón', async () => {
    const log: Log = { events: [], sponsored: [] };
    const approve = buildExpected({ action: 'approve', milestoneIndex: 2 }, { escrow: recorded().escrow, cfg: fixtureConfig(), treasury: fixtureTreasury(), latestLedger: 1, horizonUrl: HORIZON });
    const review = await prepare(approve, deps(log));
    await send(review, true, signer(log), deps(log));
    assert.deepEqual(log.sponsored[0], { action: 'approve', escrowId: recorded().contractId, milestoneIndex: 2, signedXdr: `${FUND}+firma` });
  });
});
