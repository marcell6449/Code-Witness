// F-05: LLM_API_KEY y LLM_MODEL se validan al arrancar con un error tipado que no imprime valores.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inspect } from 'node:util';
import { ConfigError, loadLlmConfig } from '../src/config.ts';

const ENV = { LLM_API_KEY: 'clave-secreta-123', LLM_MODEL: 'proveedor/modelo-1' };

describe('loadLlmConfig', () => {
  it('lee modelo y clave', () => {
    const config = loadLlmConfig(ENV);
    assert.equal(config.model, ENV.LLM_MODEL, 'modelo');
    assert.equal(config.apiKey(), ENV.LLM_API_KEY, 'clave bajo demanda');
  });

  it('la clave no aparece al serializar ni al inspeccionar la configuración', () => {
    const config = loadLlmConfig(ENV);
    assert.doesNotMatch(`${JSON.stringify(config)}${inspect(config, { depth: 5 })}`, /clave-secreta/, 'sin fuga');
  });

  for (const name of ['LLM_API_KEY', 'LLM_MODEL'] as const) {
    for (const value of [undefined, '', '   ']) {
      it(`${name} ${JSON.stringify(value)} → ConfigError que nombra la variable`, () => {
        assert.throws(() => loadLlmConfig({ ...ENV, [name]: value }),
          (error: unknown) => error instanceof ConfigError && error.variable === name && !error.message.includes('clave-secreta'), 'tipado y sin valores');
      });
    }
  }

  for (const [name, value] of [['LLM_API_KEY', 'clave-secreta con espacios'], ['LLM_MODEL', 'modelo con espacios'], ['LLM_MODEL', 'm'.repeat(200)]] as const) {
    it(`${name} mal formada → ConfigError sin imprimirla`, () => {
      assert.throws(() => loadLlmConfig({ ...ENV, [name]: value }),
        (error: unknown) => error instanceof ConfigError && !error.message.includes(value), 'sin el valor en el mensaje');
    });
  }
});

describe('loadLlmConfig y LLM_BASE_URL', () => {
  for (const value of [undefined, '', '   ']) {
    it(`LLM_BASE_URL ${JSON.stringify(value)} → sin dirección: adaptador anterior`, () => {
      assert.equal(loadLlmConfig({ ...ENV, LLM_BASE_URL: value }).baseUrl, undefined, 'opcional');
    });
  }

  it('lee y normaliza la dirección', () => {
    assert.equal(loadLlmConfig({ ...ENV, LLM_BASE_URL: 'http://localhost:11434/v1/' }).baseUrl, 'http://localhost:11434/v1', 'Ollama local');
  });

  it('una dirección con credenciales → ConfigError sin imprimirla', () => {
    assert.throws(() => loadLlmConfig({ ...ENV, LLM_BASE_URL: 'https://u:contrasena@ejemplo.com/v1' }),
      (error: unknown) => error instanceof ConfigError && error.variable === 'LLM_BASE_URL' && !error.message.includes('contrasena'), 'sin el valor');
  });
});
