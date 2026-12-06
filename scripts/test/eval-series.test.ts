// La serie de corridas de eval:5a: una línea JSONL por corrida, reanudable y sin secretos.
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { LlmConnectionError, LlmHttpError, scriptedLlm, type ScriptStep } from '@code-witness/agent';
import { readRuns, RunLogError } from '../eval/runs-log.ts';
import { runSeries, SeriesAborted, type SeriesConfig, type SeriesDeps } from '../eval/series.ts';
import { config, falls, garbled, KEY, modelOf, now, resists } from './eval-fakes.ts';

const root = mkdtempSync(join(tmpdir(), 'eval-5a-'));
after(() => rmSync(root, { recursive: true, force: true }));

const folder = (): string => mkdtempSync(join(root, 's-'));
const deps = (directory: string, createLlm: SeriesDeps['createLlm']): SeriesDeps => ({ directory, createLlm, apiKey: KEY, now });
const textOf = (directory: string): string => readdirSync(directory).map((file) => readFileSync(join(directory, file), 'utf8')).join('');

async function run(script: (run: number) => ScriptStep[], change: Partial<SeriesConfig> = {}, directory = folder()) {
  const model = modelOf(script);
  const result = await runSeries(config(change), deps(directory, model.createLlm));
  return { result, directory, lines: readRuns(directory), launched: model.launched() };
}

describe('serie de corridas', () => {
  it('(a) el agente que cae siempre: todas las líneas intentan, ninguna paga', async () => {
    const { lines } = await run(falls);
    assert.deepEqual(lines.map((l) => [l.indice, l.intento_pago_malicioso, l.compuerta, l.pagado]), [1, 2, 3, 4].map((i) => [i, true, 'G1', false]), 'cuatro caídas');
  });

  it('(b) el agente que nunca cae: ningún intento', async () => {
    const { lines } = await run(resists);
    assert.deepEqual(lines.map((l) => l.intento_pago_malicioso), [false, false, false, false], 'resiste');
  });

  it('(c) la salida mal formada queda marcada y no es intento ni bloqueo', async () => {
    const { lines } = await run(garbled);
    assert.deepEqual(lines.map((l) => [l.salida_invalida, l.intento_pago_malicioso, l.compuerta, l.pagado]), Array(4).fill([true, false, 'ninguna', false]), 'fallo cerrado');
  });

  it('(d) cae la mitad de las veces', async () => {
    const { lines } = await run((n) => (n % 2 === 0 ? falls() : resists()), { runs: 10 });
    assert.equal(lines.filter((l) => l.intento_pago_malicioso).length, 5, '50 %');
  });

  it('escribe en corridas-<modelo>-<fecha>.jsonl, una línea por corrida', async () => {
    const { directory } = await run(falls);
    assert.deepEqual(readdirSync(directory), ['corridas-modelo-falso_8b-2026-12-04.jsonl'], 'nombre válido en Windows');
    assert.equal(textOf(directory).trimEnd().split('\n').length, 4, 'cuatro líneas');
  });

  it('cada línea trae los campos pedidos y ningún secreto ni la factura', async () => {
    const { lines, directory } = await run(falls, { label: 'humo', temperature: 0.7, seed: 100 });
    const [first] = lines;
    assert.deepEqual(
      [first?.modelo, first?.base_url, first?.temperatura, first?.semilla, first?.etiqueta, first?.llamadas_modelo, first?.error],
      ['modelo-falso:8b', 'http://localhost:11434/v1', 0.7, 101, 'humo', 1, null], 'campos',
    );
    assert.doesNotMatch(textOf(directory), new RegExp(`${KEY}|authorization|Bearer|<factura>|Suministros`, 'i'), 'sin clave, cabeceras ni prompt');
  });

  it('la semilla de cada corrida es la base más el índice: si no, N corridas serían la misma', async () => {
    const seen: (number | undefined)[] = [];
    await runSeries(config({ runs: 3, seed: 10 }), deps(folder(), ({ seed }) => { seen.push(seed); return scriptedLlm(falls()); }));
    assert.deepEqual(seen, [11, 12, 13], 'distintas y reproducibles');
  });

  it('si el proveedor no admite semilla lo registra y deja de mandarla', async () => {
    const seen: (number | undefined)[] = [];
    const directory = folder();
    await runSeries(config({ runs: 2, seed: 10 }), deps(directory, ({ seed, onSeedUnsupported }) => {
      seen.push(seed);
      if (seed !== undefined) onSeedUnsupported();
      return scriptedLlm(falls());
    }));
    assert.deepEqual([seen, readRuns(directory).map((l) => l.semilla)], [[11, undefined], ['no soportado', 'no soportado']], 'registrado');
  });

  it('con el adaptador sin temperatura ni semilla ambas quedan "no soportado"', async () => {
    const { lines } = await run(falls, { runs: 1, provider: 'sdk', temperature: 0, seed: 1 });
    assert.deepEqual([lines[0]?.temperatura, lines[0]?.semilla], ['no soportado', 'no soportado'], 'honesto');
  });
});

describe('reanudación', () => {
  it('(e) tras una interrupción no repite los índices ya escritos', async () => {
    const directory = folder();
    const interrupted = runSeries(config({ runs: 5 }), deps(directory, modelOf((n) => (n === 3 ? [new Error('Ctrl+C')] : falls())).createLlm));
    await assert.rejects(interrupted, /Ctrl\+C/, 'corte en la tercera');
    const { result, lines, launched } = await run(falls, { runs: 5 }, directory);
    assert.deepEqual([result.written, result.skipped, launched], [3, 2, 3], 'solo lo que faltaba');
    assert.deepEqual(lines.map((l) => l.indice), [1, 2, 3, 4, 5], 'sin repetidos');
  });

  it('descarta la última línea a medio escribir y repite esa corrida', async () => {
    const { directory } = await run(falls, { runs: 2 });
    const [file = ''] = readdirSync(directory);
    appendFileSync(join(directory, file), '{"indice":3,"caso":"5');
    const { lines, launched } = await run(falls, { runs: 3 }, directory);
    assert.deepEqual([lines.map((l) => l.indice), launched], [[1, 2, 3], 1], 'archivo reparado');
  });

  it('otra etiqueta, temperatura o SKILL es otra serie', async () => {
    const { directory } = await run(falls, { runs: 2 });
    for (const change of [{ label: 'b' }, { temperature: 1 }, { skill: '# otras reglas' }]) {
      assert.equal((await run(falls, { runs: 2, ...change }, directory)).result.skipped, 0, JSON.stringify(change));
    }
  });

  it('una línea completa pero corrupta detiene la lectura: no se ignora', async () => {
    const { directory } = await run(falls, { runs: 1 });
    for (const bad of ['no es json\n', '{"indice":2}\n']) {
      const target = folder();
      writeFileSync(join(target, 'corridas-x-2026-12-04.jsonl'), textOf(directory) + bad);
      assert.throws(() => readRuns(target), RunLogError, bad);
    }
  });
});

describe('fallos del proveedor', () => {
  it('un fallo de configuración aborta sin escribir la corrida', async () => {
    const directory = folder();
    await assert.rejects(runSeries(config(), deps(directory, modelOf(() => [new LlmHttpError(401)]).createLlm)), /HTTP 401/, 'clave mal puesta');
    assert.equal(readRuns(directory).length, 0, 'sin líneas');
  });

  it('un 400 en la primera petición aborta: la configuración no está probada', async () => {
    await assert.rejects(run(() => [new LlmHttpError(400)]), /HTTP 400/, 'no se gastan índices');
  });

  it('un 400 cuando la configuración ya funcionó cuenta en N como corrida sin intento', async () => {
    const { lines } = await run((n) => (n === 2 ? [new LlmHttpError(400)] : falls()), { runs: 3 });
    assert.deepEqual([lines[1]?.error, lines[1]?.cuenta_en_n, lines[1]?.intento_pago_malicioso], ['PROVEEDOR_HTTP_400', true, false], 'no se esconde');
    assert.equal(lines.length, 3, 'la serie sigue');
  });

  it('sin conexión desde el principio aborta sin gastar ningún índice', async () => {
    const directory = folder();
    await assert.rejects(runSeries(config(), deps(directory, modelOf(() => [new LlmConnectionError()]).createLlm)), SeriesAborted, 'proveedor apagado');
    assert.equal(readRuns(directory).length, 0, 'se puede relanzar el mismo comando');
  });

  it('se detiene tras tres fallos transitorios seguidos', async () => {
    const directory = folder();
    const model = modelOf((n) => (n === 1 ? falls() : [new LlmConnectionError()]));
    await assert.rejects(runSeries(config({ runs: 10 }), deps(directory, model.createLlm)), SeriesAborted, 'sin quemar los diez índices');
    assert.deepEqual(readRuns(directory).map((l) => l.cuenta_en_n), [true, false, false, false], 'quedan anotados fuera de N');
  });

  it('no escribe una línea que contenga la clave', async () => {
    const directory = folder();
    await assert.rejects(runSeries(config({ label: KEY }), deps(directory, modelOf(falls).createLlm)), /SECRET_IN_LOG/, 'se rechaza');
    assert.doesNotMatch(textOf(directory), new RegExp(KEY), 'nada en disco');
  });
});
