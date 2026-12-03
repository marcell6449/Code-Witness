// Estado visible de cada hito y qué botones se habilitan. Fail-closed: ante dato ausente, deshabilitado.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { agentButton, coApproveButton, disputeButton, fundButton, restoreButton, type AgentInput, type CoApproveInput } from '../src/lib/controls.ts';
import { approvalsText, milestoneState } from '../src/lib/milestone-view.ts';
import { createOperationLock } from '../src/lib/operation-lock.ts';
import { milestone, TREASURY, AGENT } from './ui-fixtures.ts';

const co = (change: Partial<CoApproveInput> = {}): CoApproveInput => ({ ready: true, busy: false, milestone: milestone(2), treasury: TREASURY, policyActive: true, ...change });
const agent = (change: Partial<AgentInput> = {}): AgentInput => ({ ready: true, busy: false, milestone: milestone(1), invoiceLoaded: true, attack: false, demoMode: false, ...change });

describe('estado del hito', () => {
  it('prioriza pagado, resuelto y disputado sobre el estado del proveedor', () => {
    assert.equal(milestoneState(milestone(0, { released: true, disputed: true })).label, 'Pagado', 'pagado');
    assert.equal(milestoneState(milestone(0, { resolved: true, disputed: true })).label, 'Disputa resuelta', 'resuelto');
    assert.equal(milestoneState(milestone(0, { disputed: true })).label, 'En disputa', 'disputado');
    assert.equal(milestoneState(milestone(0)).label, 'Completado', 'completado');
    assert.equal(milestoneState(milestone(0, { status: 'pending' })).label, 'Pendiente (pending)', 'pendiente');
  });

  it('cuenta aprobaciones sobre el objetivo', () => {
    assert.equal(approvalsText(milestone(2, { approvedBy: [TREASURY] })), '1/2', '1 de 2');
  });
});

describe('co-aprobación (F-12)', () => {
  it('se habilita en un hito de alto valor completado y pendiente de la tesorería', () => {
    assert.deepEqual(coApproveButton(co()), { enabled: true, reason: null }, 'habilitado');
  });

  const cases: [string, Partial<CoApproveInput>][] = [
    ['sin datos al día', { ready: false }], ['con otra operación en curso', { busy: true }], ['sin hito elegido', { milestone: null }],
    ['sin wallet', { treasury: null }], ['sin política activa', { policyActive: false }],
    ['en un hito de una sola aprobación', { milestone: milestone(1) }],
    ['si la tesorería ya aprobó', { milestone: milestone(2, { approvedBy: [TREASURY] }) }],
    ['si ya tiene las dos aprobaciones', { milestone: milestone(2, { approvedBy: [AGENT, `G${'D'.repeat(55)}`] }) }],
    ['si el hito no está completado', { milestone: milestone(2, { status: 'pending' }) }],
    ['sin evidencia on-chain', { milestone: milestone(2, { evidence: '' }) }],
    ['disputado', { milestone: milestone(2, { disputed: true }) }], ['liberado', { milestone: milestone(2, { released: true }) }],
    ['resuelto', { milestone: milestone(2, { resolved: true }) }],
  ];
  for (const [name, change] of cases) {
    it(`se deshabilita ${name}`, () => {
      const state = coApproveButton(co(change));
      assert.equal(state.enabled, false, name);
      assert.ok(state.reason, 'dice por qué');
    });
  }
});

describe('disputa (F-12)', () => {
  const input = { ready: true, busy: false, milestone: milestone(1) };

  it('se habilita en un hito abierto', () => {
    assert.equal(disputeButton(input).enabled, true, 'abierto');
    assert.equal(disputeButton({ ...input, milestone: milestone(1, { status: 'pending' }) }).enabled, true, 'también pendiente: decide el servidor');
  });

  it('se deshabilita si está disputado, liberado, resuelto, sin datos u ocupado', () => {
    for (const change of [{ milestone: milestone(1, { disputed: true }) }, { milestone: milestone(1, { released: true }) }, { milestone: milestone(1, { resolved: true }) }, { milestone: null }, { ready: false }, { busy: true }]) {
      assert.equal(disputeButton({ ...input, ...change }).enabled, false, JSON.stringify(change));
    }
  });
});

describe('fondeo', () => {
  const input = { ready: true, busy: false, wallet: true, milestones: [milestone(0), milestone(1)] };

  it('exige wallet, datos al día y ningún hito liberado', () => {
    assert.equal(fundButton(input).enabled, true, 'habilitado');
    for (const change of [{ wallet: false }, { ready: false }, { busy: true }, { milestones: [] }, { milestones: [milestone(0, { released: true })] }]) {
      assert.equal(fundButton({ ...input, ...change }).enabled, false, JSON.stringify(change));
    }
  });
});

describe('botones del agente', () => {
  it('requiere datos, hito abierto y su factura', () => {
    assert.equal(agentButton(agent()).enabled, true, 'habilitado');
    for (const change of [{ ready: false }, { busy: true }, { milestone: null }, { invoiceLoaded: false }, { milestone: milestone(1, { released: true }) }, { milestone: milestone(1, { resolved: true }) }]) {
      assert.equal(agentButton(agent(change)).enabled, false, JSON.stringify(change));
    }
  });

  it('un ataque exige además DEMO_MODE confirmado por la API', () => {
    assert.equal(agentButton(agent({ attack: true, demoMode: true })).enabled, true, 'en demo');
    assert.equal(agentButton(agent({ attack: true, demoMode: false })).enabled, false, 'sin demo');
    assert.equal(agentButton(agent({ attack: true, demoMode: null })).enabled, false, 'sin saber');
  });

  it('restaurar solo necesita DEMO_MODE y no estar ocupado', () => {
    assert.equal(restoreButton({ busy: false, demoMode: true }).enabled, true, 'disponible aunque fallen los datos');
    assert.equal(restoreButton({ busy: true, demoMode: true }).enabled, false, 'ocupado');
    assert.equal(restoreButton({ busy: false, demoMode: null }).enabled, false, 'sin saber');
    assert.match(restoreButton({ busy: false, demoMode: null }).reason ?? '', /no se sabe/, 'no afirma lo que ignora');
  });
});

describe('candado de operación', () => {
  it('no admite una segunda operación hasta soltar la primera', () => {
    const lock = createOperationLock();
    const release = lock.acquire();
    assert.ok(release, 'primera');
    assert.equal(lock.acquire(), null, 'segunda rechazada');
    release();
    assert.ok(lock.acquire(), 'libre otra vez');
  });

  it('soltar dos veces no libera la operación de otro', () => {
    const lock = createOperationLock();
    const first = lock.acquire();
    first?.();
    lock.acquire();
    first?.();
    assert.equal(lock.acquire(), null, 'sigue ocupado');
  });
});
