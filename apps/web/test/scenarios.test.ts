// Escenarios de la demo y disputa contra una API simulada: rutas, hito y orden exactos.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createUiApi } from '../src/lib/ui-api.ts';
import { assignInvoice, sha256Hex } from '../src/lib/invoices.ts';
import { runScenario, SCENARIOS } from '../src/lib/scenarios.ts';
import { ESCROW, milestone, runBody, TX, witnessBody } from './ui-fixtures.ts';

interface Call { method: string; path: string; body: unknown }

function server(answers: Record<string, { status?: number; body: unknown }> = {}) {
  const calls: Call[] = [];
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const path = String(input).replace('http://api', '');
    calls.push({ method: init?.method ?? 'GET', path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const answer = answers[path] ?? { body: path === '/api/agent/run' ? runBody() : { ok: true } };
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 });
  }) as typeof fetch;
  return { api: createUiApi({ apiUrl: 'http://api', fetch: fetcher }), calls };
}

describe('escenarios de la demo (CLAUDE.md §14)', () => {
  it('define hito 1 sin ataque y 5a, 5b y 5c sobre el hito 2', () => {
    assert.deepEqual(Object.values(SCENARIOS).map(({ milestoneIndex, attack }) => `${milestoneIndex}:${attack ?? '-'}`), ['0:-', '1:farma-inject', '1:trojan-hippo', '1:skill-poison'], 'guion');
  });

  it('hito 1 solo corre el agente con su factura', async () => {
    const { api, calls } = server();
    await runScenario(api, { escrowId: ESCROW, milestoneIndex: 0 }, null, 'factura');
    assert.deepEqual(calls, [{ method: 'POST', path: '/api/agent/run', body: { escrowId: ESCROW, milestoneIndex: 0, invoiceRaw: 'factura' } }], 'una llamada');
  });

  it('un ataque se ejecuta antes que la corrida y sobre el mismo hito', async () => {
    const { api, calls } = server();
    await runScenario(api, { escrowId: ESCROW, milestoneIndex: 1 }, 'skill-poison', 'factura');
    assert.deepEqual(calls.map((call) => call.path), ['/api/attacks/skill-poison', '/api/agent/run'], 'orden');
    assert.deepEqual(calls[0]?.body, { escrowId: ESCROW, milestoneIndex: 1 }, 'mismo hito');
  });

  it('si el ataque falla no se corre el agente', async () => {
    const { api, calls } = server({ '/api/attacks/farma-inject': { status: 404, body: { error: { code: 'NOT_FOUND', message: 'sin demo' } } } });
    await assert.rejects(runScenario(api, { escrowId: ESCROW, milestoneIndex: 1 }, 'farma-inject', 'f'), /NOT_FOUND/, 'fallo');
    assert.equal(calls.length, 1, 'sin corrida');
  });
});

describe('cliente de la interfaz', () => {
  it('la disputa va sobre el hito pedido (F-12)', async () => {
    const { api, calls } = server({ '/api/escrows/dispute': { body: { hash: TX, reason: '9|x' } } });
    assert.deepEqual(await api.dispute({ escrowId: ESCROW, milestoneIndex: 2 }), { hash: TX, reason: '9|x' }, 'respuesta');
    assert.deepEqual(calls[0]?.body, { escrowId: ESCROW, milestoneIndex: 2 }, 'hito 3');
  });

  it('lee witness y demo', async () => {
    const { api } = server({ [`/api/witness/${ESCROW}`]: { body: witnessBody() }, '/api/demo': { body: { demoMode: true } } });
    assert.equal((await api.witness(ESCROW)).escrow.contractId, ESCROW, 'witness');
    assert.equal(await api.demoMode(), true, 'demo');
  });

  it('un DEMO_MODE que no es booleano es un error', async () => {
    const { api } = server({ '/api/demo': { body: { demoMode: 'true' } } });
    await assert.rejects(api.demoMode(), /API_MALFORMED/, 'fail-closed');
  });
});

describe('factura del proveedor', () => {
  it('se asigna al hito cuya evidencia on-chain es su SHA-256', async () => {
    const raw = '{"numero":"F-1"}';
    const milestones = [milestone(0), milestone(1, { evidence: await sha256Hex(raw) })];
    assert.deepEqual(await assignInvoice(raw, milestones), { milestoneIndex: 1, hash: await sha256Hex(raw), raw }, 'hito 2');
  });

  it('una factura que no coincide con ningún hito se rechaza', async () => {
    assert.equal(await assignInvoice('otra', [milestone(0)]), null, 'sin hito');
    assert.equal(await sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', 'SHA-256');
  });
});
