// Lectura estricta de apps/api: lo que no tenga la forma esperada es un error, nunca un panel vacío "en verde".
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseRun } from '../src/lib/run-result.ts';
import { initialWitness, nextWitness } from '../src/lib/witness-state.ts';
import { parseWitness } from '../src/lib/witness.ts';
import { ESCROW, runBody, TX, witnessBody } from './ui-fixtures.ts';

const changed = (key: string, value: unknown): Record<string, unknown> => ({ ...witnessBody(), [key]: value });

describe('parseWitness', () => {
  it('lee política, hitos, memorias con origen, recibos, auditoría y anclajes', () => {
    const view = parseWitness(witnessBody(), ESCROW);
    assert.equal(view.escrow.milestones.length, 3, 'hitos');
    assert.deepEqual([view.memories[0]?.source, view.memories[0]?.anchored, view.receipts[0]?.result], ['invoice', true, 'rejected'], 'filas');
    assert.deepEqual([view.audits[0]?.codes, view.anchors[0]?.txHash, view.skill?.highValueThreshold], [['MISSING_RECEIPT'], TX, '0.4000000'], 'trazas');
  });

  it('admite sin política ni umbral', () => {
    const view = parseWitness({ ...witnessBody(), policy: null, skill: null }, ESCROW);
    assert.deepEqual([view.policy, view.skill], [null, null], 'ausentes explícitos');
  });

  it('un origen de memoria desconocido se muestra como desconocido', () => {
    const [row] = witnessBody()['memories'] as Record<string, unknown>[];
    assert.equal(parseWitness(changed('memories', [{ ...row, payload: { source: 'otro' } }]), ESCROW).memories[0]?.source, 'desconocido', 'no se inventa');
  });

  it('rechaza otro escrow, campos ausentes o de otro tipo', () => {
    assert.throws(() => parseWitness(witnessBody(), `C${'A'.repeat(55)}`), /API_MALFORMED/, 'escrow ajeno');
    for (const [key, value] of [['memories', {}], ['audits', [{ id: 1 }]], ['escrow', null], ['skill', { highValueThreshold: 4 }]] as const) {
      assert.throws(() => parseWitness(changed(key, value), ESCROW), /API_MALFORMED/, key);
    }
  });

  it('rechaza un hito sin sus banderas', () => {
    const escrow = witnessBody()['escrow'] as { milestones: Record<string, unknown>[] };
    const broken = { ...escrow, milestones: [{ ...escrow.milestones[0], released: undefined }] };
    assert.throws(() => parseWitness(changed('escrow', broken), ESCROW), /API_MALFORMED/, 'released ausente');
  });
});

describe('parseRun', () => {
  it('lee eventos, compuerta, anclaje y parada', () => {
    const run = parseRun({ ...runBody(), stop: { code: 'LLM_TIMEOUT', message: 'tarde' } });
    assert.deepEqual([run.events.length, run.gate?.ok, run.anchor.status, run.stop?.code], [1, false, 'confirmed', 'LLM_TIMEOUT'], 'corrida');
  });

  it('admite una corrida sin compuerta', () => {
    assert.equal(parseRun(runBody(null)).gate, null, 'no llegó a pedir el pago');
  });

  it('rechaza una compuerta mal formada', () => {
    for (const gate of [{ ok: 'si' }, { ok: true, failures: [], auditLogId: 1 }, { ok: true, failures: [{}], auditLogId: 1, checks: [] }]) {
      assert.throws(() => parseRun({ ...runBody(null), gate }), /API_MALFORMED/, JSON.stringify(gate));
    }
  });
});

describe('estado de la lectura', () => {
  const view = parseWitness(witnessBody(), ESCROW);

  it('empieza cargando y pasa a listo', () => {
    assert.equal(initialWitness.status, 'loading', 'cargando');
    assert.deepEqual(nextWitness(initialWitness, { view }), { status: 'ready', view, error: null }, 'listo');
  });

  it('tras un fallo conserva los datos solo como desactualizados', () => {
    const failed = nextWitness({ status: 'ready', view, error: null }, { error: 'API_UNREACHABLE: x' });
    assert.deepEqual([failed.status, failed.view, failed.error], ['error', view, 'API_UNREACHABLE: x'], 'nunca vuelve a listo');
  });
});
