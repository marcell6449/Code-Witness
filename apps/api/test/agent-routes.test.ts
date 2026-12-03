// POST /api/agent/run (§9, §13): entrada estricta, una corrida por hito, anclaje al terminar cada corrida
// y sin secretos en el log. Modelo falso y AgentDeps simuladas; la compuerta real está en agent-gate*.test.ts.
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { describe, it } from 'node:test';
import { honestScript, scriptedLlm, type LlmClient } from '@code-witness/agent';
import type { AgentDeps, ApiContract, MilestoneRef } from '@code-witness/contracts';
import { mockAgentDeps } from '@code-witness/contracts/mocks';
import type { AnchorResult } from '@code-witness/core';
import { StrKey } from '@stellar/stellar-sdk';
import type { FastifyServerOptions } from 'fastify';
import { agentRoutes } from '../src/agent/routes.ts';
import { createRunService, type RunServiceDeps } from '../src/agent/run-service.ts';
import { buildServer, WEB_ORIGIN } from '../src/server.ts';

type Out = ApiContract['POST /api/agent/run']['out'];

const REF: MilestoneRef = { escrowId: StrKey.encodeContract(Buffer.alloc(32, 21)), milestoneIndex: 0 };
const BODY = { ...REF, invoiceRaw: '{"numero":"F-1"}' };
const CONFIRMED: AnchorResult = { status: 'confirmed', merkleRoot: 'aa'.repeat(32), txHash: 'bb'.repeat(32) };

interface World { releases: number; anchors: number; created: MilestoneRef[]; anchor: () => Promise<AnchorResult>; change: (run: MilestoneRef) => Partial<AgentDeps> }

const newWorld = (): World => ({ releases: 0, anchors: 0, created: [], anchor: async () => CONFIRMED, change: () => ({}) });

function depsFor(world: World, extra: Partial<RunServiceDeps>): RunServiceDeps {
  return {
    llm: perRunLlm(), readSkill: async () => '# Reglas', now: () => new Date(),
    createAgentDeps: (run) => {
      world.created.push(run);
      const deps: AgentDeps = { ...mockAgentDeps(true, run), ...world.change(run) };
      return { ...deps, requestRelease: (raw, veto) => { world.releases += 1; return deps.requestRelease(raw, veto); } };
    },
    anchorNow: () => { world.anchors += 1; return world.anchor(); },
    limits: { maxToolCalls: 8, llmTimeoutMs: 200, toolTimeoutMs: 200, releaseTimeoutMs: 60, totalTimeoutMs: 5_000 },
    anchorTimeoutMs: 60,
    ...extra,
  };
}

/** Guion honesto sin estado: el paso sale de los turnos ya respondidos, así corridas simultáneas no se pisan. */
function perRunLlm(): LlmClient {
  return {
    complete: (request, signal) => {
      const [first] = request.messages;
      const match = first?.role === 'user' ? /hito (\d) del escrow (C[A-Z2-7]{55})/.exec(first.text) : null;
      const step = request.messages.filter((message) => message.role === 'tool').length;
      const script = honestScript({ escrowId: match?.[2] ?? '', milestoneIndex: Number(match?.[1]) });
      return scriptedLlm(script.slice(step, step + 1)).complete(request, signal);
    },
  };
}

async function server(world: World, extra: Partial<RunServiceDeps> = {}, logger: FastifyServerOptions['logger'] = false) {
  return buildServer({ routes: [agentRoutes(createRunService(depsFor(world, extra)))], logger });
}

const post = (app: Awaited<ReturnType<typeof server>>, payload: unknown = BODY, headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url: '/api/agent/run', payload: payload as object, headers });

describe('POST /api/agent/run', () => {
  it('corre el agente, pide la liberación una vez y ancla al terminar', async () => {
    const world = newWorld();
    const response = await post(await server(world));
    assert.equal(response.statusCode, 200, response.body);
    const out = response.json<Out>();
    assert.equal(out.gate?.ok, true, 'compuerta');
    assert.deepEqual(out.anchor, CONFIRMED, 'anclaje');
    assert.equal(out.stop, undefined, 'sin parada');
    assert.deepEqual([world.releases, world.anchors, world.created], [1, 1, [REF]], 'una liberación, un anclaje, hito del operador');
    assert.equal(out.events.at(-1)?.type, 'anchor', 'evento del anclaje');
  });

  for (const [label, payload] of [
    ['campo extra', { ...BODY, amount: '1' }], ['sin factura', { ...REF }], ['factura vacía', { ...BODY, invoiceRaw: '' }],
    ['factura demasiado larga', { ...BODY, invoiceRaw: 'x'.repeat(16_385) }], ['hito fuera de rango', { ...BODY, milestoneIndex: 5 }],
    ['hito como texto', { ...BODY, milestoneIndex: '0' }], ['escrow inválido', { ...BODY, escrowId: 'GABC' }], ['intent del cliente', { ...BODY, citedEntryIds: [] }],
  ] as const) {
    it(`entrada inválida (${label}) → 400 INVALID_BODY sin efectos`, async () => {
      const world = newWorld();
      const response = await post(await server(world), payload);
      assert.equal(response.statusCode, 400, response.body);
      assert.equal(response.json<{ error: { code: string } }>().error.code, 'INVALID_BODY', 'código');
      assert.deepEqual([world.created.length, world.anchors], [0, 0], 'ni corrida ni anclaje');
    });
  }

  it('sin adaptador de modelo → 503 LLM_ADAPTER_UNAVAILABLE sin efectos', async () => {
    const world = newWorld();
    const response = await post(await server(world, { llm: null }));
    assert.equal(response.statusCode, 503, response.body);
    assert.equal(response.json<{ error: { code: string } }>().error.code, 'LLM_ADAPTER_UNAVAILABLE', 'código');
    assert.deepEqual([world.created.length, world.anchors, world.releases], [0, 0, 0], 'nada escrito ni anclado');
  });

  it('CORS solo para la web local', async () => {
    const app = await server(newWorld());
    const allowed = await post(app, BODY, { origin: WEB_ORIGIN });
    const foreign = await post(app, BODY, { origin: 'http://evil.test' });
    assert.equal(allowed.headers['access-control-allow-origin'], WEB_ORIGIN, 'web');
    assert.equal(foreign.headers['access-control-allow-origin'], undefined, 'ajeno');
  });
});

describe('anclaje al terminar la corrida', () => {
  const out = async (world: World, extra: Partial<RunServiceDeps> = {}) => (await post(await server(world, extra))).json<Out>();

  it('ancla cuando la compuerta rechaza', async () => {
    const world = newWorld();
    world.change = () => ({ requestRelease: async () => ({ ok: false, auditLogId: 2, failures: [{ rule: 'MISSING_RECEIPT', detail: 'x' }], checks: [] }) });
    assert.equal((await out(world)).gate?.ok, false, 'rechazo');
    assert.equal(world.anchors, 1, 'anclado');
  });

  it('ancla cuando la corrida acaba en error del agente', async () => {
    const world = newWorld();
    const result = await out(world, { llm: scriptedLlm([new Error('boom')]) });
    assert.equal(result.stop?.code, 'LLM_ERROR', 'parada');
    assert.equal(world.anchors, 1, 'anclado');
  });

  it('ancla aunque armar la corrida lance una excepción', async () => {
    const world = newWorld();
    const response = await post(await server(world, { createAgentDeps: () => { throw new Error('boom'); } }));
    assert.equal(response.statusCode, 500, 'error');
    assert.equal(world.anchors, 1, 'anclado');
  });

  for (const [label, anchor, code] of [
    ['sin confirmar', async () => ({ status: 'failed' as const, code: 'ANCHOR_UNCONFIRMED' as const, message: `tx ${'cc'.repeat(32)} sin confirmar` }), 'ANCHOR_UNCONFIRMED'],
    ['con excepción', async () => { throw new Error('password=hunter2'); }, 'ANCHOR_ERROR'],
    ['sin respuesta', () => new Promise<never>(() => undefined), 'ANCHOR_TIMEOUT'],
  ] as const) {
    it(`un anclaje ${label} es un estado propio: no cambia el resultado ni repite el pago`, async () => {
      const world = newWorld();
      world.anchor = anchor;
      const result = await out(world);
      assert.equal(result.gate?.ok, true, 'resultado intacto');
      assert.equal(result.anchor.status, 'failed', 'estado del anclaje');
      assert.equal(result.anchor.status === 'failed' ? result.anchor.code : '', code, 'código');
      assert.equal(world.releases, 1, 'un solo pago pedido');
      assert.doesNotMatch(JSON.stringify(result), /hunter2/, 'sin detalle interno');
    });
  }

  it('el anclaje sin confirmar conserva el hash para reintentarlo', async () => {
    const world = newWorld();
    world.anchor = async () => ({ status: 'failed', code: 'ANCHOR_UNCONFIRMED', message: `tx ${'cc'.repeat(32)} sin confirmar` });
    const result = await out(world);
    assert.ok(result.anchor.status === 'failed' && result.anchor.message.includes('cc'.repeat(32)), 'hash en el mensaje');
  });
});

describe('una sola corrida por hito', () => {
  it('dos corridas simultáneas del mismo hito: una 409 RUN_IN_PROGRESS y una sola liberación', async () => {
    const world = newWorld();
    // El pago de la primera corrida sigue en curso cuando llega la segunda.
    world.change = (run) => ({ requestRelease: async (raw) => { await new Promise((resolve) => setTimeout(resolve, 25)); return mockAgentDeps(true, run).requestRelease(raw); } });
    const app = await server(world);
    const responses = await Promise.all([post(app), post(app)]);
    assert.deepEqual(responses.map((r) => r.statusCode).sort(), [200, 409], 'una entra');
    assert.equal(responses.find((r) => r.statusCode === 409)?.json<{ error: { code: string } }>().error.code, 'RUN_IN_PROGRESS', 'código');
    assert.equal(world.releases, 1, 'una liberación');
  });

  it('hitos distintos corren a la vez, y el mismo hito vuelve a admitirse al terminar', async () => {
    const world = newWorld();
    const app = await server(world);
    const both = await Promise.all([post(app), post(app, { ...BODY, milestoneIndex: 1 })]);
    assert.deepEqual(both.map((r) => r.statusCode), [200, 200], 'independientes');
    assert.equal((await post(app)).statusCode, 200, 'candado liberado');
  });

  it('tras un resultado incierto el hito sigue tomado hasta que la liberación en curso termina', async () => {
    const world = newWorld();
    let settle: () => void = () => undefined;
    const pending = new Promise<void>((resolve) => { settle = resolve; });
    world.change = (run) => ({ requestRelease: async (raw) => { await pending; return mockAgentDeps(true, run).requestRelease(raw); } });
    const app = await server(world);
    const first = (await post(app)).json<Out>();
    assert.equal(first.stop?.code, 'RELEASE_UNCERTAIN', 'incierto');
    assert.equal((await post(app)).statusCode, 409, 'sin segunda corrida mientras pueda estar pagando');
    assert.equal(world.releases, 1, 'sin reintento');
    settle();
    await new Promise((resolve) => setImmediate(resolve));
    world.change = () => ({});
    assert.equal((await post(app)).statusCode, 200, 'liberado al terminar');
  });
});

describe('log del servidor', () => {
  it('registra la corrida con id de correlación y nunca el mensaje del proveedor del modelo', async () => {
    const lines: string[] = [];
    const stream = new Writable({ write(chunk, _encoding, done) { lines.push(String(chunk)); done(); } });
    const app = await server(newWorld(), { llm: scriptedLlm([new Error('401 clave sk-SECRETO')]) }, { level: 'info', stream });
    await post(app);
    const log = lines.join('');
    assert.match(log, /"runId":"[0-9a-f-]{36}"/, 'correlación');
    assert.match(log, /LLM_ERROR/, 'código');
    assert.doesNotMatch(log, /SECRETO/, 'sin la clave');
  });
});
