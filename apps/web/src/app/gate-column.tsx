'use client';
// Columna 3 (B16 / CLAUDE.md §13): semáforo G0-G5, códigos de fallo, anclaje MEMO_HASH y trazas del Witness.
import type { AgentRunResult, GateCheckView, RunAnchorView, WitnessState } from '../lib/api-client.ts';
import { GATE_LABELS, type GateId } from '../lib/demo-presets.ts';
import { stellarExpertUrl } from '../lib/horizon.ts';

const GATE_ORDER: readonly GateId[] = ['G0', 'G1', 'G2', 'G3', 'G4', 'G5'];

function statusClass(status: GateCheckView['status'] | 'idle'): string {
  if (status === 'ok') return 'gate-item gate-ok';
  if (status === 'fail') return 'gate-item gate-fail';
  return 'gate-item gate-skipped';
}

function GateTrafficLight({ lastRun }: { lastRun: AgentRunResult | null }) {
  const byId = new Map((lastRun?.gate?.checks ?? []).map((c) => [c.id, c.status]));
  return (
    <div className="gate-grid">
      {GATE_ORDER.map((id) => {
        const st = byId.get(id) ?? 'idle';
        return (
          <div key={id} className={statusClass(st)}>
            <span><strong>{id}</strong> · {GATE_LABELS[id]}</span>
            <span className="mono">{st === 'idle' ? '—' : st.toUpperCase()}</span>
          </div>
        );
      })}
    </div>
  );
}

function AnchorBox({ anchor }: { anchor: RunAnchorView | undefined }) {
  if (!anchor) return <p>Sin anclaje en esta sesión.</p>;
  if (anchor.status === 'confirmed') {
    return (
      <dl>
        <dt>Estado</dt><dd className="ok">Confirmado on-chain</dd>
        <dt>MEMO_HASH</dt><dd className="mono">{anchor.merkleRoot}</dd>
        <dt>Transacción</dt>
        <dd><a className="mono" href={stellarExpertUrl('tx', anchor.txHash)} target="_blank" rel="noreferrer">{anchor.txHash}</a></dd>
      </dl>
    );
  }
  if (anchor.status === 'nothing_to_anchor') return <p>Sin hojas nuevas por anclar.</p>;
  return <p className="error">Anclaje falló ({anchor.code}): {anchor.message}</p>;
}

function WitnessSummary({ witness, onRefresh }: { witness: WitnessState | null; onRefresh: () => void }) {
  return (
    <section className="card">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h3>Trazas del Witness</h3>
        <button type="button" onClick={onRefresh}>Actualizar</button>
      </div>
      {witness ? (
        <dl>
          <dt>Saldo escrow</dt><dd>{witness.escrow.balance} USDC</dd>
          <dt>Memorias</dt><dd>{witness.memories.length}</dd>
          <dt>Recibos</dt><dd>{witness.receipts.length}</dd>
          <dt>Auditorías</dt><dd>{witness.audits.length}</dd>
          <dt>Lotes anclados</dt><dd>{witness.anchors.length}</dd>
        </dl>
      ) : <p>Conecta apps/api (A15) para ver trazas en vivo del escrow.</p>}
    </section>
  );
}

export function GateColumn({ lastRun, witness, onRefresh }: {
  lastRun: AgentRunResult | null; witness: WitnessState | null; onRefresh: () => void;
}) {
  const failures = lastRun?.gate?.failures ?? [];
  return (
    <div className="col">
      <section className="card">
        <h2>3. Compuerta ActionGate (G0–G5)</h2>
        <GateTrafficLight lastRun={lastRun} />
        {lastRun?.gate?.releaseTxHash && (
          <p className="ok">
            Pago liberado: <a className="mono" href={stellarExpertUrl('tx', lastRun.gate.releaseTxHash)} target="_blank" rel="noreferrer">{lastRun.gate.releaseTxHash}</a>
          </p>
        )}
        {failures.length > 0 && (
          <div className="stack">
            {failures.map((f, i) => <p key={`${f.rule}-${i}`} className="error"><strong>{f.rule}:</strong> {f.detail}</p>)}
          </div>
        )}
      </section>
      <section className="card">
        <h3>Anclaje Merkle en Stellar</h3>
        <AnchorBox anchor={lastRun?.anchor} />
      </section>
      <WitnessSummary witness={witness} onRefresh={onRefresh} />
    </div>
  );
}
