/** @jsxRuntime automatic */
// F-11: semáforo G0-G5 de la última corrida de esta página (icono, texto y código, no solo color), veredicto,
// anclaje y trazas. Sin corrida terminada no hay ninguna regla en verde. REVISIÓN HUMANA: auditoría.
import type { RunAnchor, RunGate } from '@code-witness/contracts';
import { lightsOf, ruleText, verdictOf, type Light, type LightState, type VerdictTone } from '../lib/gate-lights.ts';
import type { LastRun } from '../lib/last-run.ts';
import { short } from '../lib/milestone-view.ts';
import type { WitnessState } from '../lib/witness-state.ts';
import { PanelState, TxLink } from './panel-state.tsx';
import { TraceLists } from './trace-lists.tsx';

const STATE: Record<LightState, { icon: string; text: string }> = {
  ok: { icon: '✓', text: 'PASA' }, fail: { icon: '✗', text: 'FALLA' }, skipped: { icon: '–', text: 'NO EVALUADA' }, unknown: { icon: '?', text: 'SIN EVALUAR' },
};
const VERDICT_ICON: Record<VerdictTone, string> = { paid: '✓', blocked: '✗', uncertain: '⚠', none: '?' };

function Verdict({ run }: { run: LastRun | null }) {
  if (run?.status === 'running') return <p className="verdict none">… Evaluando «{run.label}»: todavía no hay resultado.</p>;
  if (run?.status === 'failed') return <p className="verdict uncertain" role="alert">⚠ Corrida «{run.label}» sin resultado: no dar ningún pago por hecho.</p>;
  const gate = run?.outcome.gate ?? null;
  const verdict = verdictOf(gate, run?.outcome.stop);
  return (
    <div className={`verdict ${verdict.tone}`} role="status">
      <strong>{VERDICT_ICON[verdict.tone]} {run ? `${run.label} · hito ${run.milestoneIndex + 1}: ` : ''}{verdict.title}</strong>
      {verdict.txHash && <span>Pago: <TxLink hash={verdict.txHash} /></span>}
      {gate?.failures.map((f, i) => <span key={`${f.rule}-${i}`}><code>{f.rule}</code> {ruleText(f.rule)} — {f.detail}</span>)}
      {gate === null && verdict.codes.map((code) => <code key={code}>{code}</code>)}
    </div>
  );
}

function LightRow({ light }: { light: Light }) {
  return (
    <li className={`light ${light.state}`} data-state={light.state}>
      <span className="icon" aria-hidden="true">{STATE[light.state].icon}</span>
      <span><strong>{light.id}</strong> {light.name}</span>
      <span className="state">{STATE[light.state].text}</span>
      {light.codes.length > 0 && <span className="codes">{light.codes.map((code) => <span key={code}><code>{code}</code> {ruleText(code)}</span>)}</span>}
    </li>
  );
}

function RunAnchorLine({ anchor }: { anchor: RunAnchor }) {
  if (anchor.status === 'nothing_to_anchor') return <p>Anclaje al terminar la corrida: no había nada pendiente.</p>;
  if (anchor.status === 'failed') return <p className="error" role="alert">✗ Anclaje al terminar la corrida: {anchor.code} {anchor.message}</p>;
  return <p>MEMO_HASH <code>{short(anchor.merkleRoot)}</code> · <TxLink hash={anchor.txHash} label="ver en stellar.expert" /></p>;
}

function GateAnchor({ gate }: { gate: RunGate | null }) {
  if (!gate?.merkleRootHex) return null;
  return <p>MEMO_HASH comprobado por G4 <code>{short(gate.merkleRootHex)}</code> · <TxLink hash={gate.anchorTxHash} label="ver en stellar.expert" /></p>;
}

export function GateColumn({ witness, run, selected }: { witness: WitnessState; run: LastRun | null; selected: number }) {
  const outcome = run?.status === 'done' ? run.outcome : null;
  return (
    <section className="column" aria-label="Compuerta">
      <h2>Compuerta</h2>
      <PanelState witness={witness} />
      <Verdict run={run} />
      <ol className="list">{lightsOf(outcome?.gate ?? null).map((light) => <LightRow key={light.id} light={light} />)}</ol>
      <GateAnchor gate={outcome?.gate ?? null} />
      {outcome && <RunAnchorLine anchor={outcome.anchor} />}
      {witness.view && <TraceLists view={witness.view} milestoneIndex={selected} />}
    </section>
  );
}
