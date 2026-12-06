import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { checkEnvFile, checkRootEnv, type EnvFileState, type ProcessEnv } from '../lib/env-check.ts';
import { parseEnv } from '../lib/env-file.ts';

function state(file: ProcessEnv, example: Record<string, string>, actual: Record<string, string>, extra: Partial<EnvFileState> = {}): EnvFileState {
  return { file, ignored: true, exists: true, example: new Map(Object.entries(example)), actual: new Map(Object.entries(actual)), ...extra };
}

const codes = (s: EnvFileState): string[] => checkEnvFile(s).map((f) => `${f.level}:${f.code}:${f.variable ?? ''}`);

describe('checkEnvFile', () => {
  it('no reporta nada en un archivo completo', () => {
    assert.deepEqual(codes(state('apps/api/.env', { PORT: '' }, { PORT: '4001' })), [], 'no debe haber hallazgos');
  });

  it('marca como error una variable vacía', () => {
    assert.deepEqual(codes(state('apps/api/.env', { PORT: '' }, { PORT: '' })), ['error:ENV_EMPTY:PORT'], 'PORT vacía es error');
  });

  it('apps/antifraud/.env.example declara RISK_LIST sin valor', () => {
    const example = parseEnv(readFileSync(new URL('../../apps/antifraud/.env.example', import.meta.url), 'utf8'));
    assert.equal(example.get('RISK_LIST'), '', 'declarada y vacía');
  });

  it('RISK_LIST es opcional: ausente o vacía no es hallazgo', () => {
    assert.deepEqual(codes(state('apps/antifraud/.env', { RISK_LIST: '' }, {})), [], 'antifraud arranca sin lista de riesgo');
  });

  it('solo avisa si falta un valor que llega en un bloque posterior', () => {
    const found = codes(state('apps/web/.env.local', { NEXT_PUBLIC_ESCROW_CONTRACT_ID: '' }, {}));
    assert.deepEqual(found, ['warn:ENV_PENDING:NEXT_PUBLIC_ESCROW_CONTRACT_ID'], 'debe ser aviso');
  });

  it('apps/api/.env.example no declara ESCROW_CONTRACT_ID: ningún código la lee', () => {
    const example = parseEnv(readFileSync(new URL('../../apps/api/.env.example', import.meta.url), 'utf8'));
    assert.equal(example.has('ESCROW_CONTRACT_ID'), false, 'el escrowId llega en cada petición');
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

  it('rechaza AGENT_SECRET_KEY en scripts/.env con error, no aviso (§5)', () => {
    assert.deepEqual(codes(state('scripts/.env', {}, { AGENT_SECRET_KEY: 'S' })), ['error:ENV_FORBIDDEN:AGENT_SECRET_KEY'], 'la llave del agente solo vive en apps/api');
  });

  it('no exige AGENT_SECRET_KEY en scripts/.env', () => {
    assert.deepEqual(codes(state('scripts/.env', { ADMIN_SECRET_KEY: '' }, { ADMIN_SECRET_KEY: 'S', AGENT_SECRET_KEY: '' })), [], 'vacía o ausente no es hallazgo');
  });

  it('permite AGENT_SECRET_KEY en apps/api/.env', () => {
    assert.deepEqual(codes(state('apps/api/.env', { AGENT_SECRET_KEY: '' }, { AGENT_SECRET_KEY: 'S' })), [], 'ahí vive (§5)');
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

describe('referencias de los .env.example', () => {
  it('toda ruta de docs/ citada en un ejemplo existe', () => {
    for (const folder of ['apps/api', 'apps/antifraud', 'apps/web', 'scripts', 'packages/db']) {
      const text = readFileSync(new URL(`../../${folder}/.env.example`, import.meta.url), 'utf8');
      for (const [path] of text.matchAll(/docs\/[\w./-]+\.md/g)) {
        assert.ok(existsSync(new URL(`../../${path}`, import.meta.url)), `${folder}/.env.example cita ${path}, que no existe`);
      }
    }
  });
});

describe('checkRootEnv', () => {
  it('rechaza un .env en la raíz', () => {
    assert.equal(checkRootEnv(true)[0]?.code, 'ENV_ROOT_FILE', 'no debe existir .env raíz');
  });
});
