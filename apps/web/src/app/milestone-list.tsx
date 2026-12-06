/** @jsxRuntime automatic */
// F-09 y F-12: hitos del escrow; el elegido es sobre el que actúan co-aprobar, disputar y "procesar".
import type { MilestoneView } from '@code-witness/contracts';
import { approvalsText, milestoneState, short, type Tone } from '../lib/milestone-view.ts';

const ICONS: Record<Tone, string> = { good: '✓', bad: '!', warn: '●', neutral: '○' };

function disputeText(m: MilestoneView): string {
  if (m.resolved) return 'disputa resuelta';
  return m.disputed ? 'disputa abierta' : 'sin disputa';
}

function Item({ m, selected, onSelect }: { m: MilestoneView; selected: boolean; onSelect: (index: number) => void }) {
  const state = milestoneState(m);
  return (
    <li>
      <button type="button" className="milestone" aria-pressed={selected} onClick={() => onSelect(m.index)}>
        <span className="line"><strong>Hito {m.index + 1} · {m.amount} USDC</strong><span className={`badge ${state.tone}`}>{ICONS[state.tone]} {state.label}</span></span>
        <span className="line"><span>Receptor <code>{short(m.receiver)}</code></span><span>Evidencia <code>{short(m.evidence)}</code></span></span>
        <span>Aprobaciones {approvalsText(m)} · {disputeText(m)}</span>
      </button>
    </li>
  );
}

export function MilestoneList({ milestones, selected, onSelect }: { milestones: MilestoneView[]; selected: number; onSelect: (index: number) => void }) {
  if (milestones.length === 0) return <p>El escrow no tiene hitos.</p>;
  return <ul className="list">{milestones.map((m) => <Item key={m.index} m={m} selected={m.index === selected} onSelect={onSelect} />)}</ul>;
}
