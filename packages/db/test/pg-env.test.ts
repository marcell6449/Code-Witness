// El script "test" carga packages/db/.env y una suite PG omitida avisa en voz alta (sin red ni BD).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { pgSkip } from './pg-env.ts';

function skipWith(url: string | undefined): { reason: string | false; warnings: string[] } {
  const warnings: string[] = [];
  return { reason: pgSkip('memoria', url, (line) => warnings.push(line)), warnings };
}

describe('pgSkip', () => {
  it('sin TEST_DATABASE_URL omite y avisa nombrando la suite', () => {
    const { reason, warnings } = skipWith(undefined);
    assert.equal(reason, 'sin TEST_DATABASE_URL', 'motivo de la omisión');
    assert.equal(warnings.length, 1, 'un aviso');
    assert.match(warnings[0] ?? '', /PG_TESTS_SKIPPED.*"memoria".*NO se ejecutó/, 'aviso explícito');
  });

  it('una variable vacía cuenta como ausente', () => {
    assert.equal(skipWith('').reason, 'sin TEST_DATABASE_URL', 'vacía no es una BD');
  });

  it('con TEST_DATABASE_URL no omite ni avisa', () => {
    assert.deepEqual(skipWith('postgres://app@localhost/code_witness_test'), { reason: false, warnings: [] }, 'corre');
  });
});

describe('script test de packages/db', () => {
  it('precarga packages/db/.env', () => {
    const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { scripts: { test: string } };
    assert.match(manifest.scripts.test, /--import \.\/test\/load-env\.ts/, 'sin exportar variables a mano');
  });
});
