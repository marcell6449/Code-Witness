/** @jsxRuntime automatic */
// F-10: columna Agente. Los botones llaman a /api/attacks y /api/agent/run; el modelo corre en apps/api.
import type { MilestoneView } from '@code-witness/contracts';
import { agentButton, restoreButton, type ButtonState } from '../lib/controls.ts';
import { loadedInvoice, type Invoice } from '../lib/invoices.ts';
import type { LastRun } from '../lib/last-run.ts';
import { SCENARIOS, type ScenarioId } from '../lib/scenarios.ts';
import type { WitnessState } from '../lib/witness-state.ts';
import { ActionButton } from './action-button.tsx';
import { InvoiceLoader } from './invoice-loader.tsx';
import { RunLog } from './run-log.tsx';

export interface AgentColumnProps {
  witness: WitnessState; demoMode: boolean | null; busy: string | null; selected: number; invoices: Invoice[]; run: LastRun | null;
  onScenario: (id: ScenarioId) => void; onSelectedRun: () => void; onRestore: () => void; onFiles: (files: File[]) => void;
}

const milestoneAt = (witness: WitnessState, index: number): MilestoneView | null => witness.view?.escrow.milestones.find((m) => m.index === index) ?? null;

function runState(props: AgentColumnProps, index: number, attack: boolean): ButtonState {
  const milestone = milestoneAt(props.witness, index);
  return agentButton({
    ready: props.witness.status === 'ready', busy: props.busy !== null, milestone, attack, demoMode: props.demoMode,
    invoiceLoaded: loadedInvoice(props.invoices, milestone) !== null,
  });
}

function DemoNotice({ demoMode }: { demoMode: boolean | null }) {
  if (demoMode === true) return <p className="info">API en DEMO_MODE: los botones DEMO alteran datos a propósito.</p>;
  if (demoMode === false) return <p className="warn">La API no está en DEMO_MODE: los botones DEMO quedan deshabilitados.</p>;
  return <p className="warn">No se sabe si la API está en DEMO_MODE: los botones DEMO quedan deshabilitados.</p>;
}

function Scenarios(props: AgentColumnProps) {
  const ids = Object.keys(SCENARIOS) as ScenarioId[];
  return (
    <div className="actions">
      {ids.map((id) => {
        const s = SCENARIOS[id];
        return <ActionButton key={id} id={id} label={s.label} detail={s.detail} demo={s.attack !== null} state={runState(props, s.milestoneIndex, s.attack !== null)} onClick={() => props.onScenario(id)} />;
      })}
      <ActionButton id="restore" label="Restaurar SKILL.md" detail="deshace 5c" demo state={restoreButton({ busy: props.busy !== null, demoMode: props.demoMode })} onClick={props.onRestore} />
      <ActionButton id="selected" label={`Procesar hito ${props.selected + 1}`} detail="corrida sin ataque del hito elegido" state={runState(props, props.selected, false)} onClick={props.onSelectedRun} />
    </div>
  );
}

export function AgentColumn(props: AgentColumnProps) {
  return (
    <section className="column" aria-label="Agente">
      <h2>Agente</h2>
      <DemoNotice demoMode={props.demoMode} />
      <Scenarios {...props} />
      <InvoiceLoader milestones={props.witness.view?.escrow.milestones ?? []} invoices={props.invoices} onFiles={props.onFiles} />
      <RunLog run={props.run} />
    </section>
  );
}
