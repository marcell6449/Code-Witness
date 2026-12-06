// AgentDeps (para B): atadas al hito de la corrida y sin ninguna herramienta que pague sin compuerta.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { StrKey } from '@stellar/stellar-sdk';
import { withGate, type GateDeps, type MemoryWriter, type MilestoneRef } from '@code-witness/core';
import { createAgentDepsFactory } from '../src/gate/agent-deps.ts';
import { createAntifraudClient } from '../src/gate/antifraud-client.ts';

const RUN: MilestoneRef = { escrowId: StrKey.encodeContract(Buffer.alloc(32, 8)), milestoneIndex: 1 };

function wiring() {
  const calls: unknown[][] = [];
  const memory: MemoryWriter = { remember: async (...args) => { calls.push(['remember', ...args]); return { entryId: 3, globalSeq: 9 }; } };
  const audits: string[] = [];
  const gate = withGate({
    loadSnapshot: async () => { throw new Error('no debe leerse'); },
    anchors: {} as GateDeps['anchors'], payment: {} as GateDeps['payment'],
    audit: async (record) => { audits.push(record.failures.map((f) => f.rule).join()); return audits.length; }, timeoutMs: 50,
  });
  const deps = createAgentDepsFactory({
    memory, gate, skillPolicyHash: async () => 'ab'.repeat(32),
    verifyInvoice: async (...args) => { calls.push(['verify', ...args]); return { receiptId: 1, result: 'approved', reasons: [] }; },
  })(RUN);
  return { deps, calls, audits };
}

describe('createAgentDeps', () => {
  it('solo expone recordar, verificar factura y pedir liberación', () => {
    assert.deepEqual(Object.keys(wiring().deps).sort(), ['remember', 'requestRelease', 'verifyInvoice'], 'ninguna herramienta de pago directa');
  });

  it('remember y verifyInvoice usan el hito de la corrida y la política del disco', async () => {
    const { deps, calls } = wiring();
    assert.deepEqual(await deps.remember('decision', 'model', { a: 1 }), { entryId: 3 });
    await deps.verifyInvoice('{"numero":"F"}');
    assert.deepEqual(calls, [['remember', RUN, 'decision', 'model', { a: 1 }], ['verify', RUN, 'ab'.repeat(32), '{"numero":"F"}']]);
  });

  it('requestRelease pasa por la compuerta: otro hito → INTENT_MISMATCH auditado', async () => {
    const { deps, audits } = wiring();
    const result = await deps.requestRelease({ escrowId: RUN.escrowId, milestoneIndex: 2, citedEntryIds: [] });
    assert.equal(result.ok, false);
    assert.deepEqual(audits, ['INTENT_MISMATCH']);
  });

  it('requestRelease rechaza receiver o amount del modelo', async () => {
    const { deps } = wiring();
    const result = await deps.requestRelease({ ...RUN, citedEntryIds: [], receiver: 'G' });
    assert.equal(result.failures[0]?.rule, 'INVALID_INTENT');
  });
});

describe('createAntifraudClient', () => {
  const reply = (status: number, body: unknown): typeof fetch => async () => new Response(JSON.stringify(body), { status });

  it('acepta una respuesta válida', async () => {
    const verify = createAntifraudClient('http://af', reply(200, { receiptId: 4, result: 'rejected', reasons: ['RISK_SCORE_HIGH'] }));
    assert.deepEqual(await verify(RUN, 'ab'.repeat(32), 'x'), { receiptId: 4, result: 'rejected', reasons: ['RISK_SCORE_HIGH'] });
  });

  it('rechaza respuestas mal formadas, con campos extra o de error', async () => {
    for (const fake of [reply(200, { receiptId: '4', result: 'approved', reasons: [] }), reply(200, { receiptId: 4, result: 'approved', reasons: [], extra: 1 }), reply(400, {})]) {
      await assert.rejects(createAntifraudClient('http://af', fake)(RUN, 'ab'.repeat(32), 'x'), 'fail-closed');
    }
  });
});
