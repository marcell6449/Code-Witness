// LLM_BASE_URL es opcional (vacía: adaptador anterior) y está declarada en los .env.example que la leen.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { checkEnvFile, type ProcessEnv } from '../lib/env-check.ts';
import { parseEnv } from '../lib/env-file.ts';

const NAME = 'LLM_BASE_URL';
const FILES: readonly ProcessEnv[] = ['apps/api/.env', 'scripts/.env'];

describe('check-env y LLM_BASE_URL', () => {
  for (const file of FILES) {
    it(`vacía en ${file} solo avisa y dice que es opcional`, () => {
      const findings = checkEnvFile({ file, ignored: true, exists: true, example: new Map([[NAME, '']]), actual: new Map() });
      assert.deepEqual(findings.map((f) => [f.level, f.code, f.variable]), [['warn', 'ENV_PENDING', NAME]], 'aviso');
      assert.match(findings[0]?.message ?? '', /opcional/, 'motivo');
    });

    it(`${file}.example la declara sin valor`, () => {
      const example = parseEnv(readFileSync(new URL(`../../${file}.example`, import.meta.url), 'utf8'));
      assert.equal(example.get(NAME), '', 'declarada y vacía');
    });
  }
});
