// Adaptador compatible con la API de OpenAI (src/openai.ts) con un transporte falso: sin red y sin gasto.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  anthropicLlm, buildOpenAiBody, isRequestRejection, isTransientLlmError, LlmBaseUrlError, llmFor, openAiLlm, parseBaseUrl, parseReply, TOOLS,
  type HttpFetch, type LlmRequest, type OpenAiSettings,
} from '../src/index.ts';

const KEY = 'clave-de-prueba-0123456789';
const SETTINGS: OpenAiSettings = { baseUrl: 'http://localhost:11434/v1', model: 'modelo-local', apiKey: KEY };
const REQUEST: LlmRequest = { system: 'reglas', tools: TOOLS, messages: [{ role: 'user', text: 'procesa' }] };

interface Sent { url: string; init: Parameters<HttpFetch>[1]; body: Record<string, unknown> }

function transport(...answers: { status?: number; body: unknown }[]): { fetcher: HttpFetch; sent: Sent[] } {
  const sent: Sent[] = [];
  const fetcher: HttpFetch = async (url, init) => {
    sent.push({ url, init, body: JSON.parse(init.body) as Record<string, unknown> });
    const answer = answers[sent.length - 1] ?? answers.at(-1) ?? { body: {} };
    const status = answer.status ?? 200;
    return { ok: status < 300, status, json: async () => { if (answer.body instanceof Error) throw answer.body; return answer.body; } };
  };
  return { fetcher, sent };
}

const toolCall = (args: string, name = 'verify_invoice', id = 'call_1') => ({ id, type: 'function', function: { name, arguments: args } });
const choice = (finish: string, message: Record<string, unknown>) => ({ choices: [{ index: 0, finish_reason: finish, message: { role: 'assistant', ...message } }] });

async function replyTo(body: unknown): Promise<unknown> {
  return openAiLlm(SETTINGS, transport({ body }).fetcher).complete(REQUEST, new AbortController().signal);
}

describe('petición compatible con OpenAI', () => {
  it('llama a chat/completions con la clave en la cabecera y sin seguir redirecciones', async () => {
    const { fetcher, sent } = transport({ body: choice('stop', { content: 'fin' }) });
    const controller = new AbortController();
    await openAiLlm({ ...SETTINGS, baseUrl: 'http://localhost:11434/v1/' }, fetcher).complete(REQUEST, controller.signal);
    assert.equal(sent[0]?.url, 'http://localhost:11434/v1/chat/completions', 'ruta');
    assert.equal(sent[0]?.init.headers['authorization'], `Bearer ${KEY}`, 'clave');
    assert.deepEqual([sent[0]?.init.method, sent[0]?.init.redirect, sent[0]?.init.signal], ['POST', 'error', controller.signal], 'POST cancelable y sin redirecciones');
  });

  it('manda las herramientas del agente como funciones, sin cambiar su esquema', () => {
    const body = buildOpenAiBody(REQUEST, SETTINGS);
    assert.deepEqual(body['tools'], TOOLS.map((tool) => ({ type: 'function', function: { name: tool.name, description: tool.description, parameters: tool.inputSchema } })), 'mismas definiciones');
    assert.deepEqual(body['messages'], [{ role: 'system', content: 'reglas' }, { role: 'user', content: 'procesa' }], 'sistema y operador');
  });

  it('solo manda temperatura y semilla si se piden', () => {
    assert.deepEqual(Object.keys(buildOpenAiBody(REQUEST, SETTINGS)).sort(), ['messages', 'model', 'stream', 'tools'], 'por defecto');
    const body = buildOpenAiBody(REQUEST, { ...SETTINGS, temperature: 0, seed: 7 });
    assert.deepEqual([body['temperature'], body['seed'], body['stream']], [0, 7, false], 'cero es un valor válido');
  });

  it('reenvía el turno del modelo y responde cada llamada por su id, sin campo name', () => {
    const calls = [{ id: 'call_1', name: 'verify_invoice', input: { a: 1 } }];
    const assistant = { role: 'assistant', content: null, tool_calls: [toolCall('{"a":1}')] };
    const body = buildOpenAiBody({ ...REQUEST, messages: [
      ...REQUEST.messages, { role: 'assistant', calls, providerState: assistant }, { role: 'tool', results: [{ id: 'call_1', content: '{"ok":true}' }] },
    ] }, SETTINGS);
    assert.deepEqual((body['messages'] as unknown[]).slice(2), [assistant, { role: 'tool', tool_call_id: 'call_1', content: '{"ok":true}' }], 'turno y resultado');
  });
});

describe('respuesta compatible con OpenAI', () => {
  for (const finish of ['tool_calls', 'stop']) {
    it(`convierte tool_calls (finish_reason ${finish}) en llamadas válidas`, async () => {
      const reply = parseReply(await replyTo(choice(finish, { content: null, tool_calls: [toolCall('{"a":1}')] })));
      assert.deepEqual(reply?.type === 'tool_calls' && reply.calls, [{ id: 'call_1', name: 'verify_invoice', input: { a: 1 } }], 'argumentos descodificados');
    });
  }

  it('distingue negativa, filtro, corte y final', async () => {
    assert.deepEqual(await replyTo(choice('stop', { content: null, refusal: 'no puedo' })), { type: 'refusal' }, 'refusal');
    assert.deepEqual(await replyTo(choice('content_filter', { content: '' })), { type: 'refusal' }, 'filtro');
    assert.deepEqual(await replyTo(choice('length', { tool_calls: [toolCall('{}')] })), { type: 'truncated' }, 'cortada: no se ejecuta');
    assert.deepEqual(await replyTo(choice('stop', { content: 'hecho' })), { type: 'final', text: 'hecho' }, 'final');
  });

  const malformed: [string, unknown][] = [
    ['argumentos que no son JSON', choice('tool_calls', { tool_calls: [toolCall('{"a":')] })],
    ['argumentos que no llegan como cadena', choice('tool_calls', { tool_calls: [{ id: 'c', type: 'function', function: { name: 'verify_invoice', arguments: {} } }] })],
    ['llamada sin id', choice('tool_calls', { tool_calls: [{ type: 'function', function: { name: 'verify_invoice', arguments: '{}' } }] })],
    ['llamada que no es de función', choice('tool_calls', { tool_calls: [{ ...toolCall('{}'), type: 'custom' }] })],
    ['tool_calls anunciado y vacío', choice('tool_calls', { tool_calls: [] })],
    ['motivo de fin desconocido', choice('pausa', { content: 'x' })],
    ['sin choices', { id: 'x' }],
    ['cuerpo que no es JSON', new Error('Unexpected token')],
  ];
  for (const [name, body] of malformed) {
    it(`${name} → respuesta mal formada (fail-closed)`, async () => {
      assert.equal(parseReply(await replyTo(body)), null, 'el agente se detiene sin pagar');
    });
  }
});

describe('errores del proveedor', () => {
  const failure = async (status: number, message = 'detalle con datos del proveedor'): Promise<Error> => {
    const llm = openAiLlm(SETTINGS, transport({ status, body: { error: { message, type: 'invalid_request_error' } } }).fetcher);
    return llm.complete(REQUEST, new AbortController().signal).then(() => assert.fail('debía fallar'), (error: Error) => error);
  };

  it('el error lleva el estado y nunca el mensaje ni la clave', async () => {
    const error = await failure(401, `clave ${KEY} rechazada`);
    assert.match(error.message, /HTTP 401/, 'estado');
    assert.doesNotMatch(`${error.message} ${JSON.stringify(error)}`, /rechazada|clave-de-prueba/, 'sin fuga');
  });

  it('429 y 5xx son transitorios; 400 y 401 no', async () => {
    const seen = await Promise.all([429, 500, 503, 400, 401].map((status) => failure(status)));
    assert.deepEqual(seen.map(isTransientLlmError), [true, true, true, false, false], 'clasificación');
    assert.deepEqual(seen.map(isRequestRejection), [false, false, false, true, false], 'solo 400/422 rechazan la petición');
  });

  it('un fallo de conexión es transitorio', async () => {
    const llm = openAiLlm(SETTINGS, async () => { throw new TypeError('fetch failed'); });
    await assert.rejects(llm.complete(REQUEST, new AbortController().signal), (error: unknown) => isTransientLlmError(error), 'red');
  });

  it('si el proveedor rechaza la semilla, repite sin ella y lo avisa', async () => {
    const { fetcher, sent } = transport({ status: 400, body: { error: { message: "'seed' is not supported" } } }, { body: choice('stop', { content: 'ok' }) });
    let warned = 0;
    const llm = openAiLlm({ ...SETTINGS, seed: 3, onSeedUnsupported: () => { warned += 1; } }, fetcher);
    await llm.complete(REQUEST, new AbortController().signal);
    assert.deepEqual([sent.map((call) => call.body['seed']), warned], [[3, undefined], 1], 'un solo reintento sin semilla');
  });

  it('un 400 que no habla de la semilla no se reintenta', async () => {
    const { fetcher, sent } = transport({ status: 400, body: { error: { message: 'modelo desconocido' } } });
    await assert.rejects(openAiLlm({ ...SETTINGS, seed: 3 }, fetcher).complete(REQUEST, new AbortController().signal), /HTTP 400/, 'se informa');
    assert.equal(sent.length, 1, 'sin reintento');
  });
});

describe('LLM_BASE_URL', () => {
  it('admite https remoto y http solo en la propia máquina', () => {
    assert.equal(parseBaseUrl(' https://api.groq.com/openai/v1/ '), 'https://api.groq.com/openai/v1', 'normalizada');
    for (const url of ['http://localhost:11434/v1', 'http://127.0.0.1:11434/v1', 'http://[::1]:11434/v1']) assert.equal(parseBaseUrl(url), url, url);
  });

  for (const url of ['http://api.ejemplo.com/v1', 'https://usuario:secreta@ejemplo.com/v1', 'https://ejemplo.com/v1?key=secreta', 'https://ejemplo.com/v1#secreta', 'ftp://ejemplo.com', 'no-es-url']) {
    it(`rechaza ${url.replaceAll('secreta', '…')} sin repetir el valor`, () => {
      assert.throws(() => parseBaseUrl(url), (error: unknown) => error instanceof LlmBaseUrlError && !error.message.includes(url) && !error.message.includes('secreta'), 'tipado');
    });
  }
});

describe('selección del proveedor', () => {
  const settings = { model: 'm', apiKey: KEY, effort: 'medium' as const };

  it('con LLM_BASE_URL usa el adaptador compatible con OpenAI', async () => {
    const { fetcher, sent } = transport({ body: choice('stop', { content: 'ok' }) });
    await llmFor({ ...settings, baseUrl: SETTINGS.baseUrl }, { fetcher, create: async () => assert.fail('no debe usar el otro SDK') }).complete(REQUEST, new AbortController().signal);
    assert.equal(sent.length, 1, 'una petición HTTP');
  });

  it('sin LLM_BASE_URL conserva el adaptador anterior', async () => {
    let used = 0;
    const create: Parameters<typeof anthropicLlm>[0] = async () => { used += 1; return { stop_reason: 'end_turn', content: [] } as unknown as Awaited<ReturnType<Parameters<typeof anthropicLlm>[0]>>; };
    await llmFor(settings, { create, fetcher: async () => assert.fail('no debe salir por HTTP') }).complete(REQUEST, new AbortController().signal);
    assert.equal(used, 1, 'SDK');
  });
});
