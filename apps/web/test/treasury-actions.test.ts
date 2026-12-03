// Un envío que no es SUCCESS nunca se muestra como hecho; la disputa va sobre el hito pedido.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { sentText } from '../src/lib/treasury-actions.ts';
import { TX } from './ui-fixtures.ts';

describe('resultado de un envío', () => {
  it('SUCCESS se informa como hecho', () => {
    assert.equal(sentText({ status: 'SUCCESS', hash: TX }), `SUCCESS ${TX}`, 'hecho');
  });

  it('FAILED y UNKNOWN son fallos y el desconocido pide comprobar', () => {
    assert.throws(() => sentText({ status: 'FAILED', hash: TX }), /falló/, 'fallido');
    assert.throws(() => sentText({ status: 'UNKNOWN', hash: TX }), /desconocido.*antes de reintentar/, 'incierto');
  });
});
