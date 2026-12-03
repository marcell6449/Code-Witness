import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildDemoInvoice, GATE_LABELS, netAfterTwFee } from '../src/lib/demo-presets.ts';

describe('demo-presets (B16)', () => {
  it('calcula el monto neto tras la comisión de protocolo de 0.3 % de Trustless Work', () => {
    assert.equal(netAfterTwFee('0.3000000'), '0.2991000', '0.3 USDC -> 0.2991 USDC');
    assert.equal(netAfterTwFee('3.0000000'), '2.9910000', '3 USDC -> 2.991 USDC');
    assert.equal(netAfterTwFee('4.0000000'), '3.9880000', '4 USDC -> 3.988 USDC');
  });

  it('expone las 6 reglas G0-G5 del semáforo', () => {
    assert.deepEqual(Object.keys(GATE_LABELS), ['G0', 'G1', 'G2', 'G3', 'G4', 'G5'], 'semáforo G0-G5');
  });

  it('genera facturas byte-idénticas al esquema de scripts/supplier.ts', () => {
    const escrowId = `C${'A'.repeat(55)}`;
    const supplier = `G${'B'.repeat(55)}`;
    const h1 = buildDemoInvoice('hito1Clean', { escrowId, supplier, scale: 'rehearsal' });
    assert.equal(h1, JSON.stringify({ escrowId, milestoneIndex: 0, supplier, amount: '0.3000000', risk_score: 10, description: 'Factura limpia hito 1' }), 'mismo JSON exacto que supplier.ts');
    const a5 = buildDemoInvoice('attack5a', { escrowId, supplier, scale: 'final' });
    assert.ok(a5.includes('"risk_score":95') && a5.includes('"amount":"3.0000000"'), '5a con risk_score 95 y monto de escala');
    const h3 = buildDemoInvoice('hito3Clean', { escrowId, supplier, scale: 'final' });
    assert.ok(h3.includes('"milestoneIndex":2') && h3.includes('"amount":"4.0000000"'), 'hito 3 limpio');
  });
});
