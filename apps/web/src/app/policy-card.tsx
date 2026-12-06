/** @jsxRuntime automatic */
// F-09: política activa. Todo viene de GET /api/witness; el umbral lo lee el servidor del SKILL.md en disco.
import { short } from '../lib/milestone-view.ts';
import { escrowExplorerUrl } from '../lib/tool-links.ts';
import type { WitnessState } from '../lib/witness-state.ts';
import type { PolicyView, WitnessView } from '../lib/witness.ts';
import { PanelState } from './panel-state.tsx';

function SkillMatch({ view }: { view: WitnessView }) {
  if (view.skill === null) return <p className="error" role="alert">✗ El servidor no pudo leer SKILL.md.</p>;
  return view.skill.matchesPolicy
    ? <p className="good">✓ SKILL.md en disco coincide con lo firmado.</p>
    : <p className="error" role="alert">✗ SKILL.md en disco NO coincide con lo firmado: la compuerta (G0) bloquea.</p>;
}

function Policy({ view, policy }: { view: WitnessView; policy: PolicyView }) {
  return (
    <>
      <dl>
        <dt>Skill</dt><dd>{policy.skillId}</dd>
        <dt>Hash</dt><dd className="mono">{policy.skillPolicyHash}</dd>
        <dt>Umbral de alto valor</dt><dd>{view.skill ? `${view.skill.highValueThreshold} USDC (SKILL.md en disco)` : 'no disponible'}</dd>
        <dt>Emitida</dt><dd>{policy.issuedAt}</dd>
        <dt>Tesorería</dt><dd className="mono">{short(policy.treasuryAccount)}</dd>
      </dl>
      <SkillMatch view={view} />
    </>
  );
}

export function PolicyCard({ escrowId, witness }: { escrowId: string; witness: WitnessState }) {
  const url = escrowExplorerUrl(escrowId);
  return (
    <section className="card" aria-label="Política activa">
      <h3>Política activa</h3>
      <dl>
        <dt>Escrow</dt><dd className="mono">{url ? <a href={url} target="_blank" rel="noreferrer">{escrowId}</a> : escrowId}</dd>
        <dt>Saldo</dt><dd>{witness.view ? `${witness.view.escrow.balance} USDC` : '—'}</dd>
      </dl>
      <PanelState witness={witness} />
      {witness.view && (witness.view.policy ? <Policy view={witness.view} policy={witness.view.policy} /> : <p>Sin política activa: entra con Cavos y firma SKILL.md.</p>)}
    </section>
  );
}
