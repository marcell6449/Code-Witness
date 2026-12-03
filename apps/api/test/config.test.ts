import assert from 'node:assert/strict';
import { isAbsolute } from 'node:path';
import { describe, it } from 'node:test';
import { ConfigError, loadConfig } from '../src/config.ts';
import { antifraud } from './helpers.ts';

const ENV = {
  PORT: '4001', DATABASE_URL: 'postgres://u@localhost/db', STELLAR_HORIZON_URL: 'https://horizon.test', TW_BASE_URL: 'https://tw.test',
  TW_API_KEY: 'id.secret', ANTIFRAUD_PUBKEY: antifraud.publicKey(), SKILL_FILE_PATH: '../../packages/agent/skills/codewitness-escrow/SKILL.md',
};

describe('loadConfig', () => {
  it('lee las variables y resuelve SKILL_FILE_PATH a ruta absoluta', () => {
    const config = loadConfig(ENV);
    assert.equal(config.port, 4001, 'puerto numérico');
    assert.ok(isAbsolute(config.skillFilePath) && config.skillFilePath.endsWith('SKILL.md'), 'ruta absoluta al SKILL.md');
  });

  it('nombra la variable que falta', () => {
    assert.throws(() => loadConfig({ ...ENV, TW_API_KEY: '' }), (e: unknown) => e instanceof ConfigError && e.message.includes('TW_API_KEY'), 'mensaje claro');
  });

  it('rechaza una ANTIFRAUD_PUBKEY que no es G… válida', () => {
    assert.throws(() => loadConfig({ ...ENV, ANTIFRAUD_PUBKEY: 'G...ANTIFRAUD_PUBKEY' }), ConfigError, 'marcador del ejemplo');
  });

  it('rechaza un puerto fuera de rango', () => {
    assert.throws(() => loadConfig({ ...ENV, PORT: '70000' }), ConfigError, 'puerto > 65535');
  });
});
