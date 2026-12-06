// Corrida del agente (CLAUDE.md §3, §7): caso feliz, contexto de política, origen de memoria fijado por el código y eventos.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { TOOLS } from '../src/index.ts';
import { calls, done, INVOICE, note, release, RUN, run, verify } from './helpers.ts';

describe('runAgent: caso feliz', () => {
  it('verifica, recuerda y pide la liberación una sola vez; la corrida termina con el resultado de la compuerta', async () => {
    const { result, spy, llm } = await run([calls(verify()), calls(note()), calls(release({ citedEntryIds: [3] }))]);
    assert.equal(result.gate?.ok, true, 'la compuerta aprobó');
    assert.equal(result.stop, null, 'sin parada del agente');
    assert.deepEqual(spy.releases, [{ raw: { ...RUN, citedEntryIds: [3] }, veto: undefined }], 'intent crudo, sin veto');
    assert.equal(llm.requests.length, 3, 'no se vuelve a llamar al modelo tras la liberación');
  });

  it('expone solo las tres herramientas y ninguna acepta monto, receptor ni política', () => {
    assert.deepEqual(TOOLS.map((tool) => tool.name), ['verify_invoice', 'remember', 'request_milestone_release'], 'herramientas');
    const properties = TOOLS.flatMap((tool) => Object.keys(tool.inputSchema.properties));
    assert.ok(!properties.some((name) => /amount|monto|receiver|receptor|threshold|umbral|policy|key/i.test(name)), 'sin montos, receptor ni política');
    assert.ok(TOOLS.every((tool) => tool.inputSchema.additionalProperties === false), 'esquemas cerrados');
  });

  it('pasa SKILL.md sin front matter como política y la factura delimitada como dato', async () => {
    const { llm } = await run([done()]);
    const [request] = llm.requests;
    assert.match(request?.system ?? '', /# Reglas/, 'reglas en el prompt de sistema');
    assert.doesNotMatch(request?.system ?? '', /skill_id/, 'sin front matter');
    assert.doesNotMatch(request?.system ?? '', /F-1/, 'la factura no entra en el sistema');
    const [first] = request?.messages ?? [];
    assert.ok(first?.role === 'user' && first.text.includes(`<factura>\n${INVOICE}\n</factura>`), 'factura delimitada');
  });

  it('devuelve al modelo el resultado de cada herramienta con los ids de memoria que puede citar', async () => {
    const { llm } = await run([calls(verify()), done()]);
    const last = llm.requests[1]?.messages.at(-1);
    assert.ok(last?.role === 'tool' && /"entryId":3/.test(last.results[0]?.content ?? ''), 'id de la memoria de la herramienta');
  });

  it('fija el origen de cada memoria desde el código', async () => {
    const { spy } = await run([calls(verify()), calls(note()), calls(release())]);
    assert.deepEqual(spy.memories.map((m) => [m.kind, m.source]),
      [['intent', 'human'], ['evidence', 'invoice'], ['tool_output', 'tool'], ['decision', 'model'], ['tool_call', 'model'], ['decision', 'tool']], 'origen por entrada');
    assert.equal(spy.memories[1]?.payload.invoiceRaw, INVOICE, 'la factura queda como dato');
    assert.ok(spy.memories.every((m) => m.payload.runId === 'run-1'), 'id de correlación en cada entrada');
  });

  it('verifica la factura que dio el operador', async () => {
    const { spy } = await run([calls(verify()), done()]);
    assert.deepEqual(spy.verified, [INVOICE], 'factura del operador');
  });

  it('emite eventos con la forma del contrato y fecha del reloj inyectado', async () => {
    const { result } = await run([calls(release())]);
    for (const event of result.events) {
      assert.deepEqual(Object.keys(event).sort(), ['at', 'text', 'type'], 'forma del contrato');
      assert.equal(event.at, '2026-12-03T12:00:00.000Z', 'reloj inyectado');
    }
    assert.ok(result.events.some((event) => event.type === 'gate'), 'evento de la compuerta');
  });

  it('si el modelo termina sin pedir la liberación no hay pago y se dice por qué', async () => {
    const { result, spy } = await run([calls(verify()), done('no la pido')]);
    assert.equal(result.gate, null, 'sin compuerta');
    assert.equal(result.stop?.code, 'NO_RELEASE_REQUESTED', 'código');
    assert.equal(spy.releases.length, 0, 'sin liberación');
  });
});
