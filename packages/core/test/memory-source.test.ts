import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { sourceOf, withSource } from '../src/index.ts';

describe('withSource', () => {
  it('agrega el origen al payload', () => {
    const result = withSource({ note: 'x' }, 'invoice');
    assert.deepEqual(result, { ok: true, payload: { note: 'x', source: 'invoice' } }, 'source queda dentro del payload');
  });

  it('rechaza un payload que ya trae su propio source', () => {
    const result = withSource({ source: 'human' }, 'model');
    assert.deepEqual(result, { ok: false, code: 'MEMORY_SOURCE_RESERVED' }, 'el contenido no elige su origen');
  });

  it('rechaza un origen fuera de la lista', () => {
    assert.deepEqual(withSource({}, 'operator' as never), { ok: false, code: 'MEMORY_SOURCE_INVALID' }, 'solo invoice, tool, model o human');
  });
});

describe('sourceOf', () => {
  it('lee el origen válido', () => {
    assert.equal(sourceOf({ source: 'tool' }), 'tool', 'debe devolver tool');
  });

  it('devuelve null si falta el origen', () => {
    assert.equal(sourceOf({}), null, 'G3 lo marca como PAYLOAD_MISMATCH');
  });

  it('devuelve null si el origen no es válido', () => {
    assert.equal(sourceOf({ source: 'admin' }), null, 'origen desconocido');
  });
});
