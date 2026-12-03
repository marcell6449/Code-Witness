'use client';
// Página de operación en tres columnas (CLAUDE.md §13): Tesorería | Agente | Compuerta, con estado compartido.
import { useMemo, useState } from 'react';
import type { WebConfig } from '../lib/config.ts';
import type { EscrowConfig } from '../lib/escrow-config.ts';
import { createUiApi } from '../lib/ui-api.ts';
import { AgentColumn } from './agent-column.tsx';
import { GateColumn } from './gate-column.tsx';
import { TreasuryColumn } from './treasury-column.tsx';
import { restoreSkill, useAgent, type AgentContext } from './use-agent.ts';
import { useOperations, type Operations } from './use-operations.ts';
import { useWitness } from './use-witness.ts';

function StatusBar({ ops, refresh }: { ops: Operations; refresh: () => void }) {
  return (
    <div className="status">
      {ops.busy && <p className="info" role="status">⏳ En curso: {ops.busy}…</p>}
      {!ops.busy && ops.notice && <p className={ops.notice.ok ? 'info' : 'error'} role={ops.notice.ok ? 'status' : 'alert'}>{ops.notice.text}</p>}
      {!ops.busy && !ops.notice && <p>Sin operaciones en curso.</p>}
      <button type="button" onClick={refresh}>Actualizar datos</button>
    </div>
  );
}

function useConsole(cfg: EscrowConfig) {
  const api = useMemo(() => createUiApi({ apiUrl: cfg.apiUrl, fetch: (input, init) => fetch(input, init) }), [cfg.apiUrl]);
  const { witness, demoMode, refresh } = useWitness(api, cfg.escrowId);
  const ops = useOperations(refresh);
  const [selected, select] = useState(0);
  const context: AgentContext = { api, escrowId: cfg.escrowId, ops, witness, select };
  return { witness, demoMode, refresh, ops, selected, select, context, agent: useAgent(context) };
}

export function Console({ web, cfg }: { web: WebConfig; cfg: EscrowConfig }) {
  const { witness, demoMode, refresh, ops, selected, select, context, agent } = useConsole(cfg);
  return (
    <>
      <StatusBar ops={ops} refresh={() => void refresh()} />
      <div className="columns">
        <TreasuryColumn web={web} cfg={cfg} ops={ops} witness={witness} selected={selected} onSelect={select} />
        <AgentColumn witness={witness} demoMode={demoMode} busy={ops.busy} selected={selected} invoices={agent.invoices} run={agent.run}
          onScenario={agent.scenario} onSelectedRun={() => agent.process(selected)} onRestore={() => restoreSkill(context, selected)}
          onFiles={(files) => void agent.addFiles(files)} />
        <GateColumn witness={witness} run={agent.run} selected={selected} />
      </div>
    </>
  );
}
