// Las tres columnas pintadas en el servidor: lo que se ve, y que nada parezca verde cuando no se sabe.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AgentColumn, type AgentColumnProps } from '../src/app/agent-column.tsx';
import { GateColumn } from '../src/app/gate-column.tsx';
import { MilestoneList } from '../src/app/milestone-list.tsx';
import { PolicyCard } from '../src/app/policy-card.tsx';
import type { LastRun } from '../src/lib/last-run.ts';
import { parseRun } from '../src/lib/run-result.ts';
import { initialWitness, type WitnessState } from '../src/lib/witness-state.ts';
import { parseWitness } from '../src/lib/witness.ts';
import { ESCROW, HASH, milestone, paidGate, ROOT, runBody, TREASURY, TX, witnessBody } from './ui-fixtures.ts';

const view = parseWitness(witnessBody(), ESCROW);
const ready: WitnessState = { status: 'ready', view, error: null };
const down: WitnessState = { status: 'error', view: null, error: 'API_UNREACHABLE: sin conexión' };
const done = (gate = paidGate()): LastRun => ({ label: '5a', milestoneIndex: 1, status: 'done', outcome: parseRun(runBody(gate)) });

const gateHtml = (witness: WitnessState, run: LastRun | null): string => renderToStaticMarkup(createElement(GateColumn, { witness, run, selected: 1 }));
const count = (html: string, pattern: RegExp): number => html.match(pattern)?.length ?? 0;

describe('columna Compuerta', () => {
  it('sin corrida las seis reglas dicen "sin evaluar" y ninguna pasa', () => {
    const html = gateHtml(ready, null);
    assert.equal(count(html, /data-state="unknown"/g), 6, 'seis');
    assert.equal(count(html, /data-state="ok"/g), 0, 'ninguna verde');
  });

  it('un bloqueo muestra texto, código e icono, no solo color', () => {
    const html = gateHtml(ready, { label: '5a', milestoneIndex: 1, status: 'done', outcome: parseRun(runBody()) });
    for (const text of ['G1', 'Recibos', 'FALLA', 'MISSING_RECEIPT', '✗', 'Pago bloqueado']) assert.ok(html.includes(text), text);
  });

  it('muestra memorias con origen, recibos y enlace al MEMO_HASH en testnet', () => {
    const html = gateHtml(ready, done());
    for (const text of ['invoice', 'antifraud', 'rejected', 'MEMO_HASH', `https://stellar.expert/explorer/testnet/tx/${TX}`, ROOT.slice(0, 8)]) assert.ok(html.includes(text), text);
  });

  it('con la corrida en marcha o fallida no queda nada en verde', () => {
    for (const run of [{ label: '5a', milestoneIndex: 1, status: 'running' }, { label: '5a', milestoneIndex: 1, status: 'failed', error: 'API_UNREACHABLE' }] as LastRun[]) {
      assert.equal(count(gateHtml(ready, run), /data-state="ok"/g), 0, run.status);
    }
  });

  it('si la lectura falla después de una corrida, el fallo se ve antes que el semáforo', () => {
    const html = gateHtml(down, done());
    assert.ok(html.indexOf('role="alert"') < html.indexOf('data-state='), 'primero el fallo');
  });

  it('un fallo de la API se muestra como fallo', () => {
    const html = gateHtml(down, null);
    assert.match(html, /role="alert"/, 'alerta');
    assert.ok(html.includes('API_UNREACHABLE'), 'código');
  });

  it('cargando lo dice', () => {
    assert.match(gateHtml(initialWitness, null), /Cargando/, 'carga');
  });
});

describe('columna Tesorería', () => {
  const list = (change = {}): string => renderToStaticMarkup(createElement(MilestoneList, { milestones: [milestone(0, { released: true }), milestone(2, { approvedBy: [TREASURY], ...change })], selected: 2, onSelect: () => {} }));

  it('lista monto, receptor, evidencia, aprobaciones y disputa', () => {
    const html = list();
    for (const text of ['0.4000000', 'Hito 3', 'Pagado', '1/2', 'sin disputa', HASH.slice(0, 8), 'CCCCCCCC']) assert.ok(html.includes(text), text);
    assert.match(html, /aria-pressed="true"/, 'hito elegido');
  });

  it('marca la disputa', () => {
    assert.ok(list({ disputed: true }).includes('En disputa'), 'disputa');
  });

  it('la política muestra escrow, hash, umbral y fecha', () => {
    const html = renderToStaticMarkup(createElement(PolicyCard, { escrowId: ESCROW, witness: ready }));
    for (const text of [ESCROW, HASH, '0.4000000', '2026-12-03T10:00:00.000Z', 'coincide con lo firmado']) assert.ok(html.includes(text), text);
  });

  it('avisa si no hay política o si SKILL.md ya no coincide', () => {
    const card = (change: object): string => renderToStaticMarkup(createElement(PolicyCard, { escrowId: ESCROW, witness: { status: 'ready', error: null, view: { ...view, ...change } } }));
    assert.ok(card({ policy: null }).includes('Sin política activa'), 'sin firma');
    assert.ok(card({ skill: { highValueThreshold: '0.4000000', matchesPolicy: false } }).includes('NO coincide'), 'envenenado');
  });
});

describe('columna Agente', () => {
  const props: AgentColumnProps = {
    witness: ready, demoMode: false, busy: null, selected: 2, invoices: [0, 1].map((milestoneIndex) => ({ milestoneIndex, hash: HASH, raw: 'f' })), run: null,
    onScenario: () => {}, onSelectedRun: () => {}, onRestore: () => {}, onFiles: () => {},
  };
  const html = (change: Partial<AgentColumnProps> = {}): string => renderToStaticMarkup(createElement(AgentColumn, { ...props, ...change }));
  const button = (markup: string, id: string): string => new RegExp(`<button[^>]*data-action="${id}"[^>]*>`).exec(markup)?.[0] ?? '';

  it('sin DEMO_MODE los ataques siguen visibles, rotulados y deshabilitados', () => {
    const markup = html();
    for (const id of ['5a', '5b', '5c', 'restore']) assert.match(button(markup, id), /disabled/, id);
    assert.equal(count(markup, />DEMO</g), 4, 'rotulados');
    assert.ok(markup.includes('DEMO_MODE'), 'dice por qué');
    assert.doesNotMatch(button(markup, 'hito1'), /disabled/, 'hito 1 disponible');
  });

  it('con DEMO_MODE se habilitan', () => {
    assert.doesNotMatch(button(html({ demoMode: true }), '5b'), /disabled/, '5b');
  });

  it('ocupado o sin datos deshabilita todo', () => {
    for (const markup of [html({ busy: 'Hito 1', demoMode: true }), html({ witness: down, demoMode: true })]) {
      for (const id of ['hito1', '5a', 'selected']) assert.match(button(markup, id), /disabled/, id);
    }
  });

  it('pinta el log de eventos y el estado de la corrida', () => {
    assert.ok(html({ run: done() }).includes('run_started'), 'evento');
    assert.ok(html({ run: { label: '5a', milestoneIndex: 1, status: 'running' } }).includes('Ejecutando'), 'en marcha');
    assert.match(html({ run: { label: '5a', milestoneIndex: 1, status: 'failed', error: 'RUN_IN_PROGRESS: x' } }), /role="alert"[^>]*>[^<]*RUN_IN_PROGRESS/, 'error');
    assert.ok(html().includes('Sin corrida'), 'vacío');
  });
});
