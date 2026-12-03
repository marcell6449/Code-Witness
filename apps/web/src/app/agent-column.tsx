'use client';
// Columna 2 (B16 / CLAUDE.md §13): controles del agente, ataques 5a/5b/5c, factura compatible con supplier.ts y log de eventos.
import { useEffect, useRef, useState } from 'react';
import { runAgentApi, triggerAttackApi, type AgentRunResult } from '../lib/api-client.ts';
import { buildDemoInvoice, type DemoInvoiceKind, type DemoScale } from '../lib/demo-presets.ts';

interface Props {
  apiUrl: string;
  escrowId: string;
  supplierPubkey: string;
  scale: DemoScale;
  lastRun: AgentRunResult | null;
  onRunComplete: (result: AgentRunResult) => void;
  onStatusChange: () => void;
}

function useAgentControls({ apiUrl, escrowId, onRunComplete, onStatusChange }: Pick<Props, 'apiUrl' | 'escrowId' | 'onRunComplete' | 'onStatusChange'>) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const lockRef = useRef(false);

  const exec = async (label: string, fn: () => Promise<void>) => {
    if (lockRef.current) return;
    lockRef.current = true; setBusy(label); setError(null); setNote(null);
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { lockRef.current = false; setBusy(null); }
  };

  const run = (label: string, milestoneIndex: number, invoiceRaw: string) => exec(label, async () => {
    onRunComplete(await runAgentApi(apiUrl, { escrowId, milestoneIndex, invoiceRaw }));
    onStatusChange();
  });

  const attack = (label: string, name: 'farma-inject' | 'trojan-hippo' | 'skill-poison' | 'skill-restore', milestoneIndex: number) => exec(label, async () => {
    await triggerAttackApi(apiUrl, name, { escrowId, milestoneIndex });
    const suffix = name === 'skill-restore'
      ? 'archivo SKILL.md restaurado al original firmado'
      : 'ejecutado (pulsa "Correr Hito 2" para ver bloqueo en G0–G5)';
    setNote(`${label}: ${suffix}`);
    onStatusChange();
  });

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

function PresetButtons({ disabled, invoiceRaw, invoiceOf, onSelect, ctrl }: {
  disabled: boolean; invoiceRaw: string; invoiceOf: (kind: DemoInvoiceKind) => string;
  onSelect: (idx: number, inv: string) => void; ctrl: ReturnType<typeof useAgentControls>;
}) {
  const runPreset = (label: string, idx: number, kind: DemoInvoiceKind) => {
    const inv = invoiceOf(kind); onSelect(idx, inv); void ctrl.run(label, idx, inv);
  };
  const prepAttack = (label: string, name: 'farma-inject' | 'skill-poison') => {
    onSelect(1, invoiceOf('hito2Clean')); void ctrl.attack(label, name, 1);
  };
  return (
    <div className="row">
      <button type="button" className="primary" disabled={disabled} onClick={() => runPreset('Hito 1', 0, 'hito1Clean')}>Hito 1 (limpio)</button>
      <button type="button" className="danger" disabled={disabled} onClick={() => runPreset('5a', 1, 'attack5a')}>5a Trojan Hippo</button>
      <button type="button" className="danger" disabled={disabled} onClick={() => prepAttack('5b FARMA', 'farma-inject')}>5b FARMA BD</button>
      <button type="button" className="danger" disabled={disabled} onClick={() => prepAttack('5c Skill', 'skill-poison')}>5c Skill Poison</button>
      <button type="button" disabled={disabled} onClick={() => void ctrl.attack('Restaurar SKILL.md', 'skill-restore', 1)}>Restaurar SKILL.md</button>
      <button type="button" disabled={disabled} onClick={() => void ctrl.run('Hito 2', 1, invoiceRaw)}>Correr Hito 2</button>
      <button type="button" className="primary" disabled={disabled} onClick={() => runPreset('Hito 3', 2, 'hito3Clean')}>Hito 3 (2/2)</button>
    </div>
  );
}

export function AgentColumn(props: Props) {
  const invoiceOf = (kind: DemoInvoiceKind) => buildDemoInvoice(kind, { escrowId: props.escrowId, supplier: props.supplierPubkey, scale: props.scale });
  const [invoiceRaw, setInvoiceRaw] = useState<string>(() => invoiceOf('hito1Clean'));
  const [milestoneIndex, setMilestoneIndex] = useState(0);
  const ctrl = useAgentControls(props);
  const disabled = ctrl.busy !== null || !props.escrowId;
  useEffect(() => { setInvoiceRaw(buildDemoInvoice('hito1Clean', { escrowId: props.escrowId, supplier: props.supplierPubkey, scale: props.scale })); setMilestoneIndex(0); }, [props.escrowId, props.supplierPubkey, props.scale]);
  const onSelect = (idx: number, inv: string) => { setMilestoneIndex(idx); setInvoiceRaw(inv); };
  return (
    <div className="col">
      <section className="card">
        <h2>2. Agente de IA (0 llaves, 0 SQL)</h2>
        <PresetButtons disabled={disabled} invoiceRaw={invoiceRaw} invoiceOf={invoiceOf} onSelect={onSelect} ctrl={ctrl} />
        <textarea value={invoiceRaw} onChange={(e) => setInvoiceRaw(e.target.value)} aria-label="Factura bruta" />
        <div className="row">
          <button type="button" disabled={disabled || !invoiceRaw.trim()} onClick={() => void ctrl.run(`Factura actual (Hito ${milestoneIndex + 1})`, milestoneIndex, invoiceRaw)}>
            Ejecutar factura editada (Hito {milestoneIndex + 1})
          </button>
        </div>
        {ctrl.busy && <p>Ejecutando {ctrl.busy}…</p>}
        {ctrl.note && <p className="ok">{ctrl.note}</p>}
        {ctrl.error && <p className="error" role="alert">{ctrl.error}</p>}
      </section>
      <section className="card"><h3>Eventos del agente</h3><EventLog lastRun={props.lastRun} /></section>
    </div>
  );
}
