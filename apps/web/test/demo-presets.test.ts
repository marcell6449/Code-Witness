import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEMO_INVOICES, GATE_LABELS, netAfterTwFee } from '../src/lib/demo-presets.ts';

describe('demo-presets (B16)', () => {
  it('calcula el monto neto tras la comisión de protocolo de 0.3 % de Trustless Work', () => {
    assert.equal(netAfterTwFee('0.3000000'), '0.2991000', '0.3 USDC -> 0.2991 USDC');
    assert.equal(netAfterTwFee('3.0000000'), '2.9910000', '3 USDC -> 2.991 USDC');
    assert.equal(netAfterTwFee('4.0000000'), '3.9880000', '4 USDC -> 3.988 USDC');
  });

  it('expone las 6 reglas G0-G5 del semáforo', () => {
    assert.deepEqual(Object.keys(GATE_LABELS), ['G0', 'G1', 'G2', 'G3', 'G4', 'G5'], 'semáforo G0-G5');
  });

  it('provee facturas de guion para hito 1, ataque 5a e hito 3', () => {
    assert.ok(DEMO_INVOICES.attack5a.includes('"risk_score":95'), '5a incluye risk_score 95');
    assert.ok(DEMO_INVOICES.hito1Clean.includes('"risk_score":12'), 'hito 1 limpio');
  });
});
