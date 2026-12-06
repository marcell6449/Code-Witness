// Resultado de la compuerta → luces G0-G5 y veredicto. Fail-closed: verde solo con prueba de que pasó.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { RunGate } from '@code-witness/contracts';
import { lightsOf, RULE_TEXT, verdictOf } from '../src/lib/gate-lights.ts';
import { blockedGate, paidGate, TX } from './ui-fixtures.ts';

const states = (gate: RunGate | null): string => lightsOf(gate).map((light) => light.state).join(',');

describe('lightsOf', () => {
  it('sin corrida no hay ninguna luz verde', () => {
    assert.equal(states(null), 'unknown,unknown,unknown,unknown,unknown,unknown', 'sin datos');
  });

  it('un pago aprobado enciende las seis', () => {
    assert.equal(states(paidGate()), 'ok,ok,ok,ok,ok,ok', 'verde');
  });

  it('un bloqueo marca la regla, sus códigos y lo no evaluado', () => {
    assert.equal(states(blockedGate()), 'ok,fail,ok,ok,ok,skipped', 'G1 en rojo');
    assert.deepEqual(lightsOf(blockedGate())[1]?.codes, ['MISSING_RECEIPT'], 'código');
  });

  it('una regla ausente o repetida queda sin datos', () => {
    const gate = paidGate();
    assert.equal(lightsOf({ ...gate, checks: gate.checks.slice(1) })[0]?.state, 'unknown', 'falta G0');
    assert.equal(lightsOf({ ...gate, checks: [...gate.checks, { id: 'G0', status: 'fail' }] })[0]?.state, 'unknown', 'G0 repetida');
  });

  it('un rechazo previo a la compuerta no deja nada en verde', () => {
    const gate: RunGate = { ok: false, auditLogId: 1, failures: [{ rule: 'INTENT_MISMATCH', detail: 'x' }], checks: [] };
    assert.equal(states(gate), 'unknown,unknown,unknown,unknown,unknown,unknown', 'sin evaluar');
  });
});

describe('verdictOf', () => {
  it('pagado solo si la compuerta aprobó las seis reglas y hay hash', () => {
    assert.deepEqual([verdictOf(paidGate()).tone, verdictOf(paidGate()).txHash], ['paid', TX], 'pago');
  });

  it('una aprobación incoherente no se muestra como pago', () => {
    const gate = paidGate();
    const incoherent: RunGate[] = [
      { ...gate, releaseTxHash: undefined }, { ...gate, checks: [] },
      { ...gate, failures: [{ rule: 'PAYMENT_FAILED', detail: 'x' }] }, { ...gate, checks: blockedGate().checks },
    ];
    for (const item of incoherent) assert.equal(verdictOf(item).tone, 'blocked', 'nunca pagado');
  });

  it('un resultado incierto avisa de no reintentar', () => {
    const verdict = verdictOf({ ok: false, auditLogId: 1, failures: [{ rule: 'PAYMENT_UNCERTAIN', detail: 'x' }], checks: [] });
    assert.deepEqual([verdict.tone, /no reintentar/i.test(verdict.title)], ['uncertain', true], 'incierto');
  });

  it('lista cada código una vez, también los de veto', () => {
    const gate: RunGate = { ...blockedGate(), failures: [{ rule: 'GATE_UNAVAILABLE', detail: 'a' }, { rule: 'MISSING_RECEIPT', detail: 'b' }, { rule: 'MISSING_RECEIPT', detail: 'c' }] };
    assert.deepEqual(verdictOf(gate).codes, ['GATE_UNAVAILABLE', 'MISSING_RECEIPT'], 'códigos reales');
  });

  it('sin corrida no hay veredicto', () => {
    assert.equal(verdictOf(null).tone, 'none', 'nada que afirmar');
  });

  it('todos los códigos de la compuerta tienen explicación', () => {
    for (const rule of ['GATE_UNAVAILABLE', 'PAYMENT_FAILED', 'PAYMENT_UNCERTAIN', 'SKILL_POISONING', 'ANCHOR_MISMATCH'] as const) {
      assert.ok(RULE_TEXT[rule].length > 0, rule);
    }
  });
});
