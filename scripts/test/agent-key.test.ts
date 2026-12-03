import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { AgentKeyError, rehearsalAgentSigner } from '../lib/agent-key.ts';

const errorCode = (fn: () => unknown): string => {
  try {
    fn();
  } catch (error) {
    if (error instanceof AgentKeyError) return error.code;
    throw error;
  }
  return 'SIN_ERROR';
};

const REHEARSAL = fileURLToPath(new URL('../rehearsal.ts', import.meta.url));
const TSX = fileURLToPath(new URL('../../node_modules/tsx/dist/cli.mjs', import.meta.url));

describe('rehearsalAgentSigner (§5: AGENT_SECRET_KEY fuera de scripts desde el 3 dic)', () => {
  it('rechaza AGENT_SECRET_KEY si aparece en el entorno de scripts', () => {
    assert.equal(errorCode(() => rehearsalAgentSigner({ AGENT_SECRET_KEY: 'S' })), 'AGENT_SECRET_FORBIDDEN', 'no debe usarla nunca');
  });

  it('sin la llave, falla cerrado: scripts no puede firmar como agente', () => {
    assert.equal(errorCode(() => rehearsalAgentSigner({})), 'AGENT_SIGNER_RETIRED', 'sin firmante del agente no hay ensayo');
  });

  it('trata una llave vacía como ausente', () => {
    assert.equal(errorCode(() => rehearsalAgentSigner({ AGENT_SECRET_KEY: '' })), 'AGENT_SIGNER_RETIRED', 'vacía no es una llave');
  });
});

describe('rehearsal.ts', () => {
  it('no lee AGENT_SECRET_KEY', () => {
    assert.equal(readFileSync(REHEARSAL, 'utf8').includes('AGENT_SECRET_KEY'), false, 'el secreto temporal debe desaparecer del script');
  });

  it('se detiene con AGENT_SIGNER_RETIRED antes de tocar la red', () => {
    const env = { PATH: process.env['PATH'] ?? '', SYSTEMROOT: process.env['SYSTEMROOT'] ?? '', DEMO_SCALE: 'rehearsal', AGENT_SECRET_KEY: '', TW_BASE_URL: 'http://127.0.0.1:9', STELLAR_HORIZON_URL: 'http://127.0.0.1:9' };
    const run = spawnSync(process.execPath, [TSX, REHEARSAL], { env, encoding: 'utf8', timeout: 60_000 });
    assert.equal(run.status, 1, 'debe salir con código 1');
    assert.match(run.stdout, /"code":"AGENT_SIGNER_RETIRED"/, 'debe explicar por qué se detuvo');
    assert.doesNotMatch(run.stdout, /USDC_BOUGHT|DEPLOY|"STEP"/, 'no debe haber tocado la red');
  });
});
