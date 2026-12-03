'use client';
// Pantalla única de 3 columnas a 1080p (B16 / CLAUDE.md §13).
import { useCallback, useEffect, useState } from 'react';
import { fetchWitnessApi, type AgentRunResult, type MilestoneView, type WitnessState } from '../lib/api-client.ts';
import type { FundWebConfig, WebConfig } from '../lib/config.ts';
import { netAfterTwFee } from '../lib/demo-presets.ts';
import { AgentColumn } from './agent-column.tsx';
import { GateColumn } from './gate-column.tsx';
import { TreasuryPanel } from './treasury-panel.tsx';

function MilestonesCard({ milestones }: { milestones: MilestoneView[] }) {
  return (
    <section className="card">
      <h3>Hitos del escrow (neto tras 0.3 % TW)</h3>
      <div className="stack">
        {milestones.map((m) => (
          <div key={m.index} className="milestone-row">
            <span><strong>Hito {m.index + 1}</strong> · {m.amount} USDC (neto {netAfterTwFee(m.amount)})</span>
            <span className="mono">{m.released ? 'LIBERADO' : m.disputed ? 'DISPUTADO' : `${m.approvedBy.length}/${m.approvalsTarget} · ${m.status}`}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

export function Dashboard({ webConfig, fundConfig }: { webConfig: WebConfig; fundConfig: FundWebConfig }) {
  const [escrowId, setEscrowId] = useState(fundConfig.escrowContractId);
  const [witness, setWitness] = useState<WitnessState | null>(null);
  const [lastRun, setLastRun] = useState<AgentRunResult | null>(null);

  const refreshWitness = useCallback(() => {
    if (!escrowId.trim()) return;
    fetchWitnessApi(fundConfig.apiUrl, escrowId.trim()).then(setWitness).catch(() => setWitness(null));
  }, [fundConfig.apiUrl, escrowId]);

  useEffect(() => { refreshWitness(); }, [refreshWitness]);

  return (
    <div className="grid3">
      <div className="col">
        <section className="card">
          <div className="row">
            <label htmlFor="escrow-input"><strong>Escrow:</strong></label>
            <input id="escrow-input" value={escrowId} onChange={(e) => setEscrowId(e.target.value)} placeholder="Contract ID (C...)" style={{ flex: 1 }} />
          </div>
        </section>
        <TreasuryPanel config={webConfig} fundConfig={{ ...fundConfig, escrowContractId: escrowId }} onEscrowChange={refreshWitness} />
        {witness && <MilestonesCard milestones={witness.escrow.milestones} />}
      </div>
      <AgentColumn apiUrl={fundConfig.apiUrl} escrowId={escrowId.trim()} lastRun={lastRun} onRunComplete={setLastRun} onStatusChange={refreshWitness} />
      <GateColumn lastRun={lastRun} witness={witness} onRefresh={refreshWitness} />
    </div>
  );
}
