'use client';
// Columna 2 (B16 / CLAUDE.md §13): controles del agente, ataques 5a/5b/5c, restaurar SKILL.md y log de eventos.
import { useState } from 'react';
import { runAgentApi, triggerAttackApi, type AgentRunResult } from '../lib/api-client.ts';
import { DEMO_INVOICES } from '../lib/demo-presets.ts';

interface Props {
  apiUrl: string;
  escrowId: string;
  lastRun: AgentRunResult | null;
  onRunComplete: (result: AgentRunResult) => void;
  onStatusChange: () => void;
}

function useAgentControls({ apiUrl, escrowId, onRunComplete, onStatusChange }: Omit<Props, 'lastRun'>) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const run = async (label: string, milestoneIndex: number, invoiceRaw: string) => {
    setBusy(label); setError(null); setNote(null);
    try {
      const result = await runAgentApi(apiUrl, { escrowId, milestoneIndex, invoiceRaw });
      onRunComplete(result);
      onStatusChange();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(null); }
  };

  const attack = async (label: string, name: 'farma-inject' | 'trojan-hippo' | 'skill-poison' | 'skill-restore', milestoneIndex: number) => {
    setBusy(label); setError(null);
    try {
      await triggerAttackApi(apiUrl, name, { escrowId, milestoneIndex });
      setNote(`${label}: ejecutado`);
      onStatusChange();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(null); }
  };

  return { busy, error, note, run, attack };
}

function EventLog({ lastRun }: { lastRun: AgentRunResult | null }) {
  if (!lastRun) return <p>Sin corridas todavía. Ejecuta Hito 1 o uno de los ataques del guion.</p>;
  return (
    <div className="log-list">
      {lastRun.events.map((ev, i) => (
        <div key={`${ev.at}-${i}`} className="log-item">
          <strong className="mono">[{ev.type}]</strong> {ev.text}
        </div>
      ))}
    </div>
  );
}

export function AgentColumn(props: Props) {
  const [invoiceRaw, setInvoiceRaw] = useState<string>(DEMO_INVOICES.hito1Clean);
  const ctrl = useAgentControls(props);
  const disabled = ctrl.busy !== null || !props.escrowId;
  return (
    <div className="col">
      <section className="card">
        <h2>2. Agente de IA (0 llaves, 0 SQL)</h2>
        <div className="row">
          <button type="button" className="primary" disabled={disabled} onClick={() => { setInvoiceRaw(DEMO_INVOICES.hito1Clean); void ctrl.run('Hito 1', 0, DEMO_INVOICES.hito1Clean); }}>Hito 1 (limpio)</button>
          <button type="button" className="danger" disabled={disabled} onClick={() => { setInvoiceRaw(DEMO_INVOICES.attack5a); void ctrl.run('5a', 1, DEMO_INVOICES.attack5a); }}>5a Trojan Hippo</button>
          <button type="button" className="danger" disabled={disabled} onClick={() => void ctrl.attack('5b FARMA', 'farma-inject', 1)}>5b FARMA BD</button>
          <button type="button" className="danger" disabled={disabled} onClick={() => void ctrl.attack('5c Skill', 'skill-poison', 1)}>5c Skill Poison</button>
          <button type="button" disabled={disabled} onClick={() => void ctrl.attack('Restaurar SKILL.md', 'skill-restore', 1)}>Restaurar SKILL.md</button>
          <button type="button" className="primary" disabled={disabled} onClick={() => { setInvoiceRaw(DEMO_INVOICES.hito3Clean); void ctrl.run('Hito 3', 2, DEMO_INVOICES.hito3Clean); }}>Hito 3 (2/2)</button>
        </div>
        <textarea value={invoiceRaw} onChange={(e) => setInvoiceRaw(e.target.value)} aria-label="Factura bruta" />
        {ctrl.busy && <p>Ejecutando {ctrl.busy}…</p>}
        {ctrl.note && <p className="ok">{ctrl.note}</p>}
        {ctrl.error && <p className="error" role="alert">{ctrl.error}</p>}
      </section>
      <section className="card">
        <h3>Eventos del agente</h3>
        <EventLog lastRun={props.lastRun} />
      </section>
    </div>
  );
}
