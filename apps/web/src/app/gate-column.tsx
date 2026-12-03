'use client';
// Columna 3 (B16 / CLAUDE.md §13): semáforo G0-G5, códigos de fallo, fallback MEMO_HASH y trazas del Witness.
import type { AgentRunResult, GateCheckView, WitnessState } from '../lib/api-client.ts';
import { GATE_LABELS, type GateId } from '../lib/demo-presets.ts';
import { safeStellarExpertUrl } from '../lib/horizon.ts';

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

function resolveAnchor(lastRun: AgentRunResult | null, witness: WitnessState | null): { merkleRoot: string; txHash: string } | null {
  if (lastRun?.anchor.status === 'confirmed') return { merkleRoot: lastRun.anchor.merkleRoot, txHash: lastRun.anchor.txHash };
  if (lastRun?.gate?.merkleRootHex && lastRun.gate.anchorTxHash) return { merkleRoot: lastRun.gate.merkleRootHex, txHash: lastRun.gate.anchorTxHash };
  const last = witness?.anchors.at(-1) as { merkle_root?: unknown; merkleRoot?: unknown; tx_hash?: unknown; txHash?: unknown } | undefined;
  const root = typeof last?.merkleRoot === 'string' ? last.merkleRoot : (typeof last?.merkle_root === 'string' ? last.merkle_root : null);
  const tx = typeof last?.txHash === 'string' ? last.txHash : (typeof last?.tx_hash === 'string' ? last.tx_hash : null);
  return root && tx ? { merkleRoot: root, txHash: tx } : null;
}

function AnchorBox({ lastRun, witness }: { lastRun: AgentRunResult | null; witness: WitnessState | null }) {
  const confirmed = resolveAnchor(lastRun, witness);
  if (confirmed) {
    const href = safeStellarExpertUrl('tx', confirmed.txHash);
    return (
      <dl>
        <dt>Estado</dt><dd className="ok">Confirmado on-chain</dd>
        <dt>MEMO_HASH</dt><dd className="mono">{confirmed.merkleRoot}</dd>
        <dt>Transacción</dt>
        <dd>{href ? <a className="mono" href={href} target="_blank" rel="noreferrer">{confirmed.txHash}</a> : <span className="mono">{confirmed.txHash}</span>}</dd>
      </dl>
    );
  }
  if (lastRun?.anchor.status === 'failed') return <p className="error" role="alert">Anclaje falló ({lastRun.anchor.code}): {lastRun.anchor.message}</p>;
  return <p>Sin anclaje confirmado aún en este escrow.</p>;
}

function WitnessSummary({ witness, onRefresh }: { witness: WitnessState | null; onRefresh: () => void }) {
  const policyObj = (witness?.policy && typeof witness.policy === 'object' ? witness.policy : null) as { skill_id?: string; skillId?: string } | null;
  return (
    <section className="card">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h3>Trazas del Witness</h3>
        <button type="button" onClick={onRefresh}>Actualizar</button>
      </div>
      {witness ? (
        <dl>
          <dt>Política activa</dt><dd className="mono">{policyObj?.skillId ?? policyObj?.skill_id ?? 'sin registrar'}</dd>
          <dt>Saldo escrow</dt><dd>{witness.escrow.balance} USDC</dd>
          <dt>Memorias / Recibos</dt><dd>{witness.memories.length} memorias · {witness.receipts.length} recibos</dd>
          <dt>Auditorías / Lotes</dt><dd>{witness.audits.length} auditorías · {witness.anchors.length} lotes</dd>
        </dl>
      ) : <p>Conecta el servidor API para ver trazas en vivo del escrow.</p>}
    </section>
  );
}

export function GateColumn({ lastRun, witness, onRefresh }: {
  lastRun: AgentRunResult | null; witness: WitnessState | null; onRefresh: () => void;
}) {
  const failures = lastRun?.gate?.failures ?? [];
  const releaseHref = lastRun?.gate?.releaseTxHash ? safeStellarExpertUrl('tx', lastRun.gate.releaseTxHash) : null;
  return (
    <div className="col">
      <section className="card">
        <h2>3. Compuerta ActionGate (G0–G5)</h2>
        <GateTrafficLight lastRun={lastRun} />
        {lastRun?.gate?.releaseTxHash && (
          <p className="ok">
            Pago liberado: {releaseHref ? <a className="mono" href={releaseHref} target="_blank" rel="noreferrer">{lastRun.gate.releaseTxHash}</a> : <span className="mono">{lastRun.gate.releaseTxHash}</span>}
          </p>
        )}
        {failures.length > 0 && (
          <div className="stack">
            {failures.map((f, i) => <p key={`${f.rule}-${i}`} className="error" role="alert"><strong>{f.rule}:</strong> {f.detail}</p>)}
          </div>
        )}
      </section>
      <section className="card">
        <h3>Anclaje Merkle en Stellar</h3>
        <AnchorBox lastRun={lastRun} witness={witness} />
      </section>
      <WitnessSummary witness={witness} onRefresh={onRefresh} />
    </div>
  );
}
