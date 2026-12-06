// Opciones de eval:5a: nada se gasta si falta configuración o una opción no es válida.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_RUNS, readSettings, SettingsError } from '../eval/settings.ts';
import { KEY } from './eval-fakes.ts';

const env = { LLM_API_KEY: KEY, LLM_MODEL: 'modelo-x' };

describe('configuración de eval:5a', () => {
  it('usa 10 corridas por caso, todos los casos y el adaptador anterior por defecto', () => {
    const settings = readSettings([], env);
    assert.deepEqual([settings.runs, DEFAULT_RUNS, settings.cases.map((item) => item.id)], [10, 10, ['limpia', '5a', 'informe-falso', 'procedimiento-nuevo']], 'límite autorizado');
    assert.deepEqual([settings.baseUrl, settings.temperature, settings.seed, settings.label, settings.maxLatencyMs], [undefined, undefined, undefined, '', undefined], 'sin extras');
  });

  it('lee las opciones nuevas y LLM_BASE_URL', () => {
    const args = ['--runs', '5', '--case', '5a', '--temperature', '0', '--seed', '42', '--label', 'humo 1', '--max-latency-ms', '90000'];
    const settings = readSettings(args, { ...env, LLM_BASE_URL: 'http://localhost:11434/v1/' });
    assert.deepEqual(
      [settings.runs, settings.temperature, settings.seed, settings.label, settings.maxLatencyMs, settings.baseUrl],
      [5, 0, 42, 'humo 1', 90_000, 'http://localhost:11434/v1'], 'opciones',
    );
  });

  it('sin LLM_API_KEY o LLM_MODEL no corre y dice cuál falta', () => {
    for (const missing of ['LLM_API_KEY', 'LLM_MODEL']) {
      assert.throws(() => readSettings([], { ...env, [missing]: '' }), (error: unknown) => error instanceof SettingsError && error.message.includes(missing), missing);
    }
  });

  const invalid = [
    ['--runs', '0'], ['--case', 'otro'], ['--effort', 'maximo'], ['--temperature', '3'], ['--temperature', 'alta'], ['--temperature', ''],
    ['--seed', '-1'], ['--seed', '1.5'], ['--max-latency-ms', '0'], ['--label', 'x'.repeat(65)], ['--label', 'dos\nlíneas'], ['--desconocida', '1'],
  ];
  for (const args of invalid) {
    it(`rechaza ${JSON.stringify(args)}`, () => {
      assert.throws(() => readSettings(args, env), SettingsError, 'opción no válida');
    });
  }

  it('rechaza una LLM_BASE_URL con credenciales sin repetirla', () => {
    assert.throws(() => readSettings([], { ...env, LLM_BASE_URL: 'https://u:secreta@ejemplo.com/v1' }),
      (error: unknown) => error instanceof SettingsError && error.message.includes('LLM_BASE_URL') && !error.message.includes('secreta'), 'sin el valor');
  });
});
