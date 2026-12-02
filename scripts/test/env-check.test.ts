import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkEnvFile, checkRootEnv, type EnvFileState, type ProcessEnv } from '../lib/env-check.ts';

const BEFORE = '2026-12-02';
const AFTER = '2026-12-03';

function state(file: ProcessEnv, example: Record<string, string>, actual: Record<string, string>, extra: Partial<EnvFileState> = {}): EnvFileState {
  return { file, ignored: true, exists: true, example: new Map(Object.entries(example)), actual: new Map(Object.entries(actual)), ...extra };
}

const codes = (s: EnvFileState, today = BEFORE): string[] => checkEnvFile(s, today).map((f) => `${f.level}:${f.code}:${f.variable ?? ''}`);

describe('checkEnvFile', () => {
  it('no reporta nada en un archivo completo', () => {
    assert.deepEqual(codes(state('apps/api/.env', { PORT: '' }, { PORT: '4001' })), [], 'no debe haber hallazgos');
  });

  it('marca como error una variable vacía', () => {
    assert.deepEqual(codes(state('apps/api/.env', { PORT: '' }, { PORT: '' })), ['error:ENV_EMPTY:PORT'], 'PORT vacía es error');
  });

  it('solo avisa si falta un valor que llega en un bloque posterior', () => {
    assert.deepEqual(codes(state('apps/api/.env', { ESCROW_CONTRACT_ID: '' }, {})), ['warn:ENV_PENDING:ESCROW_CONTRACT_ID'], 'debe ser aviso');
  });

  it('rechaza el secreto de ADMIN en apps/api (§3)', () => {
    assert.deepEqual(codes(state('apps/api/.env', {}, { ADMIN_SECRET_KEY: 'S' })), ['error:ENV_FORBIDDEN:ADMIN_SECRET_KEY'], 'ADMIN no vive en api');
  });

  it('rechaza cualquier secreto en la web', () => {
    assert.deepEqual(codes(state('apps/web/.env.local', {}, { NEXT_PUBLIC_X_SECRET: 'S' })), ['error:ENV_FORBIDDEN:NEXT_PUBLIC_X_SECRET'], 'la web no guarda secretos');
  });

  it('rechaza una key de servidor de Cavos en la web', () => {
    assert.deepEqual(codes(state('apps/web/.env.local', {}, { NEXT_PUBLIC_CAVOS_APP_ID: 'cav_123' })), ['error:ENV_FORBIDDEN:NEXT_PUBLIC_CAVOS_APP_ID'], 'cav_ es secreta');
  });

  it('acepta vacío el AGENT_SECRET_KEY temporal de scripts', () => {
    assert.deepEqual(codes(state('scripts/.env', { AGENT_SECRET_KEY: '' }, {})), [], 'vacío es lo esperado');
  });

  it('avisa del AGENT_SECRET_KEY temporal antes del 3 dic', () => {
    assert.deepEqual(codes(state('scripts/.env', {}, { AGENT_SECRET_KEY: 'S' })), ['warn:ENV_TEMPORARY_SECRET:AGENT_SECRET_KEY'], 'aviso el 2 dic');
  });

  it('rechaza el AGENT_SECRET_KEY temporal desde el 3 dic', () => {
    assert.deepEqual(codes(state('scripts/.env', {}, { AGENT_SECRET_KEY: 'S' }), AFTER), ['error:ENV_TEMPORARY_SECRET:AGENT_SECRET_KEY'], 'error desde el 3 dic');
  });

  it('rechaza un valor que conserva el marcador del ejemplo', () => {
    const url = 'postgres://postgres:CLAVE_LOCAL@localhost:5432/code_witness';
    assert.deepEqual(codes(state('packages/db/.env', { MIGRATE_DATABASE_URL: url }, { MIGRATE_DATABASE_URL: url })), ['error:ENV_PLACEHOLDER:MIGRATE_DATABASE_URL'], 'falta la clave real');
  });

  it('marca un archivo que git no ignora', () => {
    assert.deepEqual(codes(state('scripts/.env', {}, {}, { ignored: false })), ['error:ENV_NOT_IGNORED:'], 'debe estar ignorado');
  });

  it('marca un archivo que falta', () => {
    assert.deepEqual(codes(state('scripts/.env', { A: '' }, {}, { exists: false })), ['error:ENV_FILE_MISSING:'], 'falta el archivo');
  });
});

describe('checkRootEnv', () => {
  it('rechaza un .env en la raíz', () => {
    assert.equal(checkRootEnv(true)[0]?.code, 'ENV_ROOT_FILE', 'no debe existir .env raíz');
  });
});
