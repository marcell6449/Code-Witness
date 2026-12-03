import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { envValues, type EnvContents, type EnvTarget, KEY_SPECS, resolveKeys, SeedError } from '../lib/seed-keys.ts';

const envs = (entries: [EnvTarget, Record<string, string>][]): EnvContents =>
  new Map(entries.map(([file, vars]) => [file, new Map(Object.entries(vars))]));

const byName = (keys: ReturnType<typeof resolveKeys>, name: string) => {
  const key = keys.find((item) => item.spec.name === name);
  if (!key) throw new Error(`no se resolvió ${name}`);
  return key;
};

const seedCode = (fn: () => unknown): string => {
  try {
    fn();
  } catch (error) {
    if (error instanceof SeedError) return error.code;
    throw error;
  }
  return 'SIN_ERROR';
};

describe('resolveKeys', () => {
  it('genera una llave por cada rol cuando no hay nada guardado', () => {
    const keys = resolveKeys(new Map(), () => Keypair.random(), false);
    assert.equal(keys.filter((key) => key.generated).length, KEY_SPECS.length, 'todas deben ser nuevas');
  });

  it('reutiliza el AGENT_SECRET_KEY de apps/api/.env', () => {
    const agent = Keypair.random();
    const keys = resolveKeys(envs([['apps/api/.env', { AGENT_SECRET_KEY: agent.secret() }]]), () => Keypair.random(), false);
    assert.equal(byName(keys, 'AGENT').publicKey, agent.publicKey(), 'el agente debe conservar su cuenta');
  });

  it('ignora un AGENT_SECRET_KEY olvidado en scripts/.env (§5)', () => {
    const agent = Keypair.random();
    const keys = resolveKeys(envs([['scripts/.env', { AGENT_SECRET_KEY: agent.secret() }]]), () => Keypair.random(), false);
    assert.notEqual(byName(keys, 'AGENT').publicKey, agent.publicKey(), 'scripts ya no es fuente de la llave del agente');
  });

  it('con force ignora lo guardado', () => {
    const agent = Keypair.random();
    const keys = resolveKeys(envs([['apps/api/.env', { AGENT_SECRET_KEY: agent.secret() }]]), () => Keypair.random(), true);
    assert.notEqual(byName(keys, 'AGENT').publicKey, agent.publicKey(), 'force debe generar otra llave');
  });

  it('rechaza una pubkey que no corresponde a su secreto', () => {
    const stored = envs([['apps/api/.env', { ANCHOR_SECRET_KEY: Keypair.random().secret(), ANCHOR_PUBKEY: Keypair.random().publicKey() }]]);
    assert.equal(seedCode(() => resolveKeys(stored, () => Keypair.random(), false)), 'KEY_CONFLICT', 'debe detectar el conflicto');
  });

  it('rechaza una pubkey guardada sin su secreto', () => {
    const stored = envs([['scripts/.env', { SUPPLIER_PUBKEY: Keypair.random().publicKey() }]]);
    assert.equal(seedCode(() => resolveKeys(stored, () => Keypair.random(), false)), 'KEY_SECRET_MISSING', 'no puede inventar el secreto');
  });

  it('rechaza un secreto que no es una llave Stellar', () => {
    const stored = envs([['apps/api/.env', { SPONSOR_SECRET_KEY: 'basura' }]]);
    assert.equal(seedCode(() => resolveKeys(stored, () => Keypair.random(), false)), 'KEY_INVALID', 'debe rechazar el secreto');
  });
});

describe('envValues', () => {
  const values = envValues(resolveKeys(new Map(), () => Keypair.random(), false));

  it('no escribe secretos de ADMIN, SUPPLIER ni AUDITOR en apps/api (§3)', () => {
    const api = [...(values.get('apps/api/.env')?.keys() ?? [])];
    assert.deepEqual(api.filter((name) => /^(ADMIN|SUPPLIER|AUDITOR)_SECRET/.test(name)), [], 'apps/api no debe recibirlos');
  });

  it('no escribe ningún secreto en la web', () => {
    const web = [...(values.get('apps/web/.env.local')?.keys() ?? [])];
    assert.deepEqual(web.filter((name) => name.includes('SECRET')), [], 'el navegador no recibe secretos');
  });

  it('no vuelve a escribir AGENT_SECRET_KEY en scripts/.env', () => {
    assert.equal(values.get('scripts/.env')?.has('AGENT_SECRET_KEY'), false, 'la llave del agente solo vive en apps/api (§5)');
  });

  it('la pubkey de antifraude es la misma en api y antifraud', () => {
    assert.equal(values.get('apps/api/.env')?.get('ANTIFRAUD_PUBKEY'), values.get('apps/antifraud/.env')?.get('ANTIFRAUD_PUBKEY'), 'deben coincidir');
  });
});
