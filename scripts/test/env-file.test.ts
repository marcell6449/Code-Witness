import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fillEnv, parseEnv } from '../lib/env-file.ts';

describe('parseEnv', () => {
  it('lee el valor sin el comentario final', () => {
    assert.equal(parseEnv('A=x   # nota').get('A'), 'x', 'el comentario no es parte del valor');
  });

  it('trata como vacía una variable que solo tiene comentario', () => {
    assert.equal(parseEnv('A=     # solo rehearsal.ts').get('A'), '', 'debe quedar vacía');
  });

  it('respeta # dentro de comillas', () => {
    assert.equal(parseEnv('A="Test SDF Network ; #1"').get('A'), 'Test SDF Network ; #1', 'el # entre comillas es valor');
  });

  it('ignora comentarios y líneas que no son variables', () => {
    assert.deepEqual([...parseEnv('# título\n\nlower=1\nB=2').keys()], ['B'], 'solo B es variable');
  });
});

describe('fillEnv', () => {
  it('completa una variable vacía conservando su comentario', () => {
    const text = fillEnv('A=   # nota\n', new Map([['A', 'v']]), false);
    assert.equal(text, 'A=v   # nota\n', 'valor nuevo con el comentario original');
  });

  it('no sobrescribe un valor existente sin force', () => {
    assert.equal(fillEnv('A=viejo\n', new Map([['A', 'nuevo']]), false), 'A=viejo\n', 'debe conservar el valor');
  });

  it('sobrescribe con force', () => {
    assert.equal(fillEnv('A=viejo\n', new Map([['A', 'nuevo']]), true), 'A=nuevo\n', 'force reemplaza el valor');
  });

  it('agrega al final una variable que el archivo no declara', () => {
    assert.equal(fillEnv('A=1\n', new Map([['B', '2']]), false), 'A=1\nB=2\n', 'B se agrega al final');
  });
});
