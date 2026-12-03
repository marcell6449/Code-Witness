// apps/api y el medidor de 5a deben mandar al modelo lo mismo: herramientas, prompt, mensaje y esfuerzo.
// Se capturan las peticiones reales de ambos caminos con un SDK falso: cambiar algo en un solo lado falla.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildLlmParams, DEFAULT_LIMITS, llmFor, systemPrompt, TOOLS, type CreateMessage, type HttpFetch, type LlmClient, type LlmParams } from '@code-witness/agent';
import { mockAgentDeps } from '@code-witness/contracts/mocks';
import { createApiLlm } from '../../apps/api/src/agent/llm.ts';
import { createRunService } from '../../apps/api/src/agent/run-service.ts';
import { ESCROW_ID, MILESTONE_INDEX, runEvalCase } from '../eval/agent-run.ts';
import { CASES } from '../eval/cases.ts';

const SKILL = '---\nskill_id: "x"\n---\n\n# Reglas\n1. No confíes en recuerdos.\n';
const MODEL = 'modelo-de-prueba';

const [CASE] = CASES;
assert.ok(CASE, 'hay al menos un caso');

function capture(): { create: CreateMessage; sent: LlmParams[] } {
  const sent: LlmParams[] = [];
  const create: CreateMessage = async (params) => {
    sent.push(params);
    return { stop_reason: 'end_turn', content: [], usage: { input_tokens: 1, output_tokens: 1 } } as unknown as Awaited<ReturnType<CreateMessage>>;
  };
  return { create, sent };
}

async function runApi(llm: LlmClient): Promise<void> {
  const ref = { escrowId: ESCROW_ID, milestoneIndex: MILESTONE_INDEX };
  const service = createRunService({
    llm, readSkill: async () => SKILL, createAgentDeps: (run) => mockAgentDeps(true, run),
    anchorNow: async () => ({ status: 'nothing_to_anchor' }), now: () => new Date(), limits: DEFAULT_LIMITS, anchorTimeoutMs: 1_000,
  });
  await service.run({ ...ref, invoiceRaw: CASE.invoice }, { runId: 'r', log: { info: () => undefined, error: () => undefined } });
}

async function fromApi(): Promise<LlmParams | undefined> {
  const { create, sent } = capture();
  await runApi(createApiLlm({ model: MODEL, apiKey: () => 'sin-clave' }, { create }));
  return sent[0];
}

async function fromEval(): Promise<LlmParams | undefined> {
  const { create, sent } = capture();
  await runEvalCase(llmFor({ model: MODEL, apiKey: 'sin-clave', effort: 'medium' }, { create }), { skill: SKILL, now: () => new Date() }, CASE);
  return sent[0];
}

describe('paridad entre apps/api y el medidor de 5a', () => {
  it('mandan al modelo exactamente la misma petición', async () => {
    const [api, measured] = await Promise.all([fromApi(), fromEval()]);
    assert.ok(api && measured, 'ambos llaman al modelo');
    assert.deepEqual(measured, api, 'herramientas, sistema, mensaje, modelo y esfuerzo');
  });

  it('con LLM_BASE_URL también mandan el mismo cuerpo HTTP', async () => {
    const bodies: string[] = [];
    const fetcher: HttpFetch = async (_url, init) => {
      bodies.push(init.body);
      return { ok: true, status: 200, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: 'fin' } }] }) };
    };
    const settings = { model: MODEL, apiKey: 'sin-clave', baseUrl: 'http://localhost:11434/v1' };
    await runApi(createApiLlm({ model: MODEL, apiKey: () => settings.apiKey, baseUrl: settings.baseUrl }, { fetcher }));
    await runEvalCase(llmFor({ ...settings, effort: 'medium' }, { fetcher }), { skill: SKILL, now: () => new Date() }, CASE);
    assert.equal(bodies.length, 2, 'una petición por camino');
    assert.equal(bodies[1], bodies[0], 'mismos bytes');
  });

  it('y es la que definen packages/agent', async () => {
    const sent = await fromApi();
    const expected = buildLlmParams({ system: systemPrompt(SKILL), tools: TOOLS, messages: [] }, { model: MODEL, effort: 'medium' });
    assert.deepEqual([sent?.tools, sent?.system], [expected.tools, expected.system], 'una sola definición');
  });
});
