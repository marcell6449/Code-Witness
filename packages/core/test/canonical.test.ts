import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AmountError, formatUsdc, toStroops } from '../src/index.ts';

describe('montos USDC', () => {
  it('completa siete decimales', () => {
    assert.equal(formatUsdc(0.3), '0.3000000', 'número de la API');
    assert.equal(formatUsdc('007.5'), '7.5000000', 'ceros a la izquierda');
  });

  it('convierte a stroops sin flotantes', () => {
    assert.equal(toStroops('922337203685.4775807'), 9223372036854775807n, 'valor mayor que 2^53');
  });

  for (const invalid of [-1, Number.NaN, Number.POSITIVE_INFINITY, 1e-8, '1.00000001', '1e3', '', ' 1', '1,5']) {
    it(`rechaza ${JSON.stringify(String(invalid))}`, () => {
      assert.throws(() => formatUsdc(invalid), AmountError, 'monto inválido');
    });
  }
});
