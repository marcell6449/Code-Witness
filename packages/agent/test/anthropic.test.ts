// Adaptador del modelo (src/anthropic.ts) con respuestas simuladas: sin red y sin gasto.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type Anthropic from '@anthropic-ai/sdk';
import { anthropicLlm, buildLlmParams, parseReply, TOOLS, type CreateMessage, type LlmRequest } from '../src/index.ts';

const SETTINGS = { model: 'modelo-de-prueba', effort: 'medium' as const };
const REQUEST: LlmRequest = { system: 'reglas', tools: TOOLS, messages: [{ role: 'user', text: 'procesa' }] };

const message = (stop: string, ...content: unknown[]): Anthropic.Message =>
  ({ stop_reason: stop, content, usage: { input_tokens: 1, output_tokens: 1 } }) as unknown as Anthropic.Message;
const use = (id: string, name: string, input: unknown) => ({ type: 'tool_use', id, name, input });

async function replyTo(response: Anthropic.Message) {
  const llm = anthropicLlm(async () => response, SETTINGS);
  return llm.complete(REQUEST, new AbortController().signal);
}

describe('petición al modelo', () => {
  it('envía las herramientas del agente como estrictas, sin cambiar su esquema', () => {
    const params = buildLlmParams(REQUEST, SETTINGS);
    assert.deepEqual(params.tools, TOOLS.map((tool) => ({ name: tool.name, description: tool.description, strict: true, input_schema: tool.inputSchema })), 'mismas definiciones');
    assert.deepEqual([params.model, params.system, params.output_config], ['modelo-de-prueba', 'reglas', { effort: 'medium' }], 'modelo, sistema y esfuerzo');
  });

  it('devuelve el contenido del turno anterior tal cual y responde cada llamada', () => {
    const content = [{ type: 'thinking', thinking: '', signature: 's' }, use('t1', 'verify_invoice', {})];
    const params = buildLlmParams({ ...REQUEST, messages: [
      ...REQUEST.messages,
      { role: 'assistant', calls: [{ id: 't1', name: 'verify_invoice', input: {} }], providerState: content },
      { role: 'tool', results: [{ id: 't1', content: '{"result":"rejected"}' }] },
    ] }, SETTINGS);
    assert.deepEqual(params.messages[1], { role: 'assistant', content }, 'bloques intactos');
    assert.deepEqual(params.messages[2], { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: '{"result":"rejected"}' }] }, 'resultado');
  });

  it('pasa la señal de cancelación al SDK', async () => {
    const seen: (AbortSignal | undefined)[] = [];
    const create: CreateMessage = async (_params, options) => { seen.push(options.signal); return message('end_turn'); };
    const controller = new AbortController();
    await anthropicLlm(create, SETTINGS).complete(REQUEST, controller.signal);
    assert.equal(seen[0], controller.signal, 'el tiempo límite del agente corta la petición');
  });
});

describe('respuesta del modelo', () => {
  it('convierte tool_use en llamadas válidas para parseReply', async () => {
    const response = message('tool_use', { type: 'text', text: 'voy' }, use('t1', 'verify_invoice', { a: 1 }));
    assert.deepEqual(parseReply(await replyTo(response)), { type: 'tool_calls', calls: [{ id: 't1', name: 'verify_invoice', input: { a: 1 } }], providerState: response.content }, 'llamada');
  });

  it('distingue negativa, corte y final', async () => {
    assert.deepEqual(await replyTo(message('refusal', use('t', 'remember', {}))), { type: 'refusal' }, 'una negativa no ejecuta nada');
    assert.deepEqual(await replyTo(message('max_tokens', use('t', 'request_milestone_release', {}))), { type: 'truncated' }, 'cortada: no se ejecuta');
    assert.deepEqual(await replyTo(message('model_context_window_exceeded')), { type: 'truncated' }, 'sin contexto');
    assert.deepEqual(await replyTo(message('end_turn', { type: 'text', text: 'hecho' })), { type: 'final', text: 'hecho' }, 'final');
  });

  it('un motivo de parada desconocido no se interpreta', async () => {
    assert.equal(parseReply(await replyTo(message('pause_turn'))), null, 'el agente se detiene (fail-closed)');
  });
});
