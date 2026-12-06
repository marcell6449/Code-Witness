import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { skillPolicyHash } from '@code-witness/core';
import { parseEnv } from '../lib/env-file.ts';
import { checkScale, type ScaleInput } from '../lib/scale-check.ts';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const REHEARSAL = read('packages/agent/skills/codewitness-escrow-rehearsal/SKILL.md');
const FINAL = read('packages/agent/skills/codewitness-escrow/SKILL.md');

function input(overrides: Partial<ScaleInput> = {}): ScaleInput {
  return { scriptsScale: 'rehearsal', webScale: 'rehearsal', skill: REHEARSAL, webSkillHash: skillPolicyHash(REHEARSAL), ...overrides };
}

const codes = (value: ScaleInput): string[] => checkScale(value).map((found) => `${found.level}:${found.code}:${found.variable ?? ''}`);

describe('checkScale: coherencia entre DEMO_SCALE y la política activa (§5, §10)', () => {
  it('acepta el ensayo con el SKILL.md de ensayo', () => {
    assert.deepEqual(codes(input()), [], 'ensayo coherente');
  });

  it('acepta la escala final con el SKILL.md final', () => {
    assert.deepEqual(codes(input({ scriptsScale: 'final', webScale: 'final', skill: FINAL, webSkillHash: skillPolicyHash(FINAL) })), [], 'final coherente');
  });

  it('rechaza el ensayo con el umbral final: ningún hito sería de alto valor', () => {
    const value = input({ skill: FINAL, webSkillHash: skillPolicyHash(FINAL) });
    assert.deepEqual(codes(value), ['error:SCALE_POLICY_MISMATCH:SKILL_FILE_PATH'], 'el hito 3 no exigiría recibo humano');
  });

  it('rechaza la escala final con el umbral de ensayo: todos los hitos serían de alto valor', () => {
    const value = input({ scriptsScale: 'final', webScale: 'final' });
    assert.deepEqual(codes(value), ['error:SCALE_POLICY_MISMATCH:SKILL_FILE_PATH'], 'los hitos 1 y 2 exigirían recibo humano');
  });

  it('rechaza que la web y los scripts usen escalas distintas', () => {
    assert.deepEqual(codes(input({ webScale: 'final' })), ['error:SCALE_MISMATCH:NEXT_PUBLIC_DEMO_SCALE'], 'una sola escala');
  });

  it('rechaza un hash de la web que no es el del SKILL.md de apps/api', () => {
    assert.deepEqual(codes(input({ webSkillHash: skillPolicyHash(FINAL) })), ['error:SKILL_HASH_MISMATCH:NEXT_PUBLIC_SKILL_POLICY_HASH'], 'la web firmaría otra política');
  });

  it('rechaza una escala desconocida', () => {
    assert.deepEqual(codes(input({ scriptsScale: 'demo', webScale: 'demo' })), ['error:SCALE_INVALID:DEMO_SCALE'], 'solo rehearsal o final');
  });

  it('rechaza un SKILL.md que no se puede leer', () => {
    assert.deepEqual(codes(input({ skill: null })), ['error:SKILL_UNREADABLE:SKILL_FILE_PATH'], 'fail-closed');
  });

  it('rechaza un SKILL.md sin front matter válido', () => {
    const broken = 'sin front matter';
    assert.deepEqual(codes(input({ skill: broken, webSkillHash: skillPolicyHash(broken) })), ['error:SKILL_UNREADABLE:SKILL_FILE_PATH'], 'fail-closed');
  });

  it('no repite los hallazgos de variables ausentes (ya son ENV_EMPTY o ENV_FILE_MISSING)', () => {
    assert.deepEqual(codes({ scriptsScale: undefined, webScale: undefined, skill: undefined, webSkillHash: undefined }), [], 'sin datos no hay comparación');
  });
});

describe('.env.example de cada proceso', () => {
  it('trae por defecto una escala y un SKILL.md coherentes', () => {
    const api = parseEnv(read('apps/api/.env.example'));
    const skill = read(`apps/api/${api.get('SKILL_FILE_PATH') ?? ''}`);
    const value = input({
      scriptsScale: parseEnv(read('scripts/.env.example')).get('DEMO_SCALE'),
      webScale: parseEnv(read('apps/web/.env.example')).get('NEXT_PUBLIC_DEMO_SCALE'),
      skill, webSkillHash: undefined,
    });
    assert.deepEqual(codes(value), [], 'los ejemplos no deben mezclar escalas');
  });
});
