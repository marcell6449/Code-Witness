// F-05: apps/api no arranca sin LLM_API_KEY y LLM_MODEL, así que check-env las exige ahí; en scripts solo avisa.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { checkEnvFile, type ProcessEnv } from '../lib/env-check.ts';
import { parseEnv } from '../lib/env-file.ts';

const LLM = ['LLM_API_KEY', 'LLM_MODEL'];
const emptyIn = (file: ProcessEnv) => checkEnvFile({
  file, ignored: true, exists: true, example: new Map(LLM.map((name) => [name, ''])), actual: new Map(LLM.map((name) => [name, ''])),
});

describe('check-env y las variables del modelo', () => {
  it('vacías en apps/api son error', () => {
    assert.deepEqual(emptyIn('apps/api/.env').map((f) => [f.level, f.code, f.variable]), LLM.map((name) => ['error', 'ENV_EMPTY', name]), 'exigidas');
  });

  it('vacías en scripts solo avisan (las usa eval-5a)', () => {
    assert.deepEqual(emptyIn('scripts/.env').map((f) => f.level), ['warn', 'warn'], 'pendientes');
  });

  for (const path of ['apps/api/.env.example', 'scripts/.env.example']) {
    it(`${path} declara las dos variables sin valor`, () => {
      const example = parseEnv(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'));
      assert.deepEqual(LLM.map((name) => example.get(name)), ['', ''], 'declaradas y vacías');
    });
  }
});
