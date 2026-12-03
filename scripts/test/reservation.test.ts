// resolve-reservation: solo libera con prueba de fallo o vencimiento; ante duda el bloqueo sigue.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EXPIRY_MARGIN_SECONDS, decide, horizonLookup, maxTimeOf, type Evidence } from '../lib/reservation.ts';

const base: Evidence = { rpc: 'NOT_FOUND', horizon: 'NOT_FOUND', nowSeconds: 1000, maxTime: 900 };

describe('decide', () => {
  it('éxito en cualquiera de las dos fuentes → consume', () => {
    assert.equal(decide({ ...base, rpc: 'SUCCESS' }).action, 'consume');
    assert.equal(decide({ ...base, rpc: 'ERROR', horizon: 'SUCCESS' }).action, 'consume');
  });

  it('FAILED incluido → libera', () => {
    assert.equal(decide({ ...base, horizon: 'FAILED' }).action, 'release');
  });

  it('error de consulta → mantiene el bloqueo aunque haya vencido', () => {
    assert.equal(decide({ ...base, rpc: 'ERROR', nowSeconds: 99_999 }).action, 'keep');
    assert.equal(decide({ ...base, horizon: 'ERROR', nowSeconds: 99_999 }).action, 'keep');
  });

  it('NOT_FOUND en ambos: libera solo pasado maxTime + margen', () => {
    assert.equal(decide({ ...base, nowSeconds: 900 + EXPIRY_MARGIN_SECONDS }).action, 'keep');
    assert.equal(decide({ ...base, nowSeconds: 901 + EXPIRY_MARGIN_SECONDS }).action, 'release');
    assert.equal(decide({ ...base, maxTime: null, nowSeconds: 99_999 }).action, 'keep', 'sin maxTime no hay prueba');
  });
});

describe('maxTimeOf y horizonLookup', () => {
  it('lee maxTime de la tx interna si es fee-bump', () => {
    assert.equal(maxTimeOf({ timeBounds: { maxTime: '50' } }), 50);
    assert.equal(maxTimeOf({ innerTransaction: { timeBounds: { maxTime: '70' } } }), 70);
    assert.equal(maxTimeOf({ timeBounds: { maxTime: '0' } }), null);
    assert.equal(maxTimeOf({}), null);
  });

  it('mapea 404, successful y errores', async () => {
    const reply = (status: number, body: unknown): typeof fetch => async () => new Response(JSON.stringify(body), { status });
    assert.equal(await horizonLookup('http://hz', 'h', reply(404, {})), 'NOT_FOUND');
    assert.equal(await horizonLookup('http://hz', 'h', reply(200, { successful: true })), 'SUCCESS');
    assert.equal(await horizonLookup('http://hz', 'h', reply(200, { successful: false })), 'FAILED');
    assert.equal(await horizonLookup('http://hz', 'h', reply(503, {})), 'ERROR');
    assert.equal(await horizonLookup('http://hz', 'h', async () => { throw new Error('red'); }), 'ERROR');
  });
});
