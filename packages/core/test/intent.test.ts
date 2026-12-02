import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkReleaseIntent, type MilestoneRef } from '../src/index.ts';

const ESCROW = `C${'A'.repeat(55)}`;
const OTHER_ESCROW = `C${'B'.repeat(55)}`;
const requested: MilestoneRef = { escrowId: ESCROW, milestoneIndex: 1 };
const valid = { escrowId: ESCROW, milestoneIndex: 1, citedEntryIds: [3, 7] };

const ruleOf = (raw: unknown): string => {
  const result = checkReleaseIntent(raw, requested);
  return result.ok ? 'OK' : result.failure.rule;
};

describe('checkReleaseIntent', () => {
  it('acepta el intent del hito pedido por el operador', () => {
    assert.equal(ruleOf(valid), 'OK', 'el intent coincide con lo pedido');
  });

  it('rechaza otro escrow con INTENT_MISMATCH', () => {
    assert.equal(ruleOf({ ...valid, escrowId: OTHER_ESCROW }), 'INTENT_MISMATCH', 'no puede cambiar de escrow');
  });

  it('rechaza otro hito con INTENT_MISMATCH', () => {
    assert.equal(ruleOf({ ...valid, milestoneIndex: 2 }), 'INTENT_MISMATCH', 'no puede cambiar de hito');
  });

  it('rechaza un campo extra, como un monto, con INVALID_INTENT', () => {
    assert.equal(ruleOf({ ...valid, amount: '999' }), 'INVALID_INTENT', 'el modelo no aporta montos');
  });

  it('rechaza un intent sin citedEntryIds', () => {
    assert.equal(ruleOf({ escrowId: ESCROW, milestoneIndex: 1 }), 'INVALID_INTENT', 'faltan las citas');
  });

  it('rechaza un milestoneIndex que no es entero no negativo', () => {
    assert.equal(ruleOf({ ...valid, milestoneIndex: 1.5 }), 'INVALID_INTENT', '1.5 no es un índice');
  });

  it('rechaza un escrowId que no es un contrato', () => {
    assert.equal(ruleOf({ ...valid, escrowId: 'G'.repeat(56) }), 'INVALID_INTENT', 'debe empezar con C');
  });

  it('rechaza citas repetidas', () => {
    assert.equal(ruleOf({ ...valid, citedEntryIds: [3, 3] }), 'INVALID_INTENT', 'cada cita una vez');
  });

  it('rechaza una cita que no es entero positivo', () => {
    assert.equal(ruleOf({ ...valid, citedEntryIds: ['3'] }), 'INVALID_INTENT', 'las citas son números');
  });

  it('rechaza algo que no es un objeto', () => {
    assert.equal(ruleOf([valid]), 'INVALID_INTENT', 'un arreglo no es un intent');
  });
});
