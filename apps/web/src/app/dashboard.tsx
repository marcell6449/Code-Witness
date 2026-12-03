'use client';
// Pantalla única de 3 columnas a 1080p (B16 / CLAUDE.md §13): cabecera dinámica, AbortController y estado RESUELTO.
import { useCallback, useEffect, useState } from 'react';
import { fetchWitnessApi, type AgentRunResult, type MilestoneView, type WitnessState } from '../lib/api-client.ts';
import type { FundWebConfig, WebConfig } from '../lib/config.ts';
import { safeNetAfterTwFee } from '../lib/demo-presets.ts';
import { safeStellarExpertUrl } from '../lib/horizon.ts';
import { AgentColumn } from './agent-column.tsx';
import { GateColumn } from './gate-column.tsx';
import { TreasuryPanel } from './treasury-panel.tsx';

const CONTRACT_ID = /^C[A-Z2-7]{55}$/;

function milestoneStatus(m: MilestoneView): string {
  if (m.released) return 'LIBERADO';
  if (m.resolved) return 'RESUELTO';
  if (m.disputed) return 'DISPUTADO';
  return `${m.approvedBy.length}/${m.approvalsTarget} · ${m.status}`;
}

function MilestonesCard({ milestones }: { milestones: MilestoneView[] }) {
  return (
    <section className="card">
      <h3>Hitos del escrow (neto tras 0,3 % TW)</h3>
      <div className="stack">
        {milestones.map((m) => (
          <div key={m.index} className="milestone-row">
            <span><strong>Hito {m.index + 1}</strong> · {m.amount} USDC (neto {safeNetAfterTwFee(m.amount)})</span>
            <span className="mono">{milestoneStatus(m)}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function TopBar({ escrowId }: { escrowId: string }) {
  const contractUrl = safeStellarExpertUrl('contract', escrowId);
  return (
    <header className="bar">
      <h1>Code Witness</h1>
      <span className="badge">Stellar testnet</span>
      <a href="https://docs.cavos.xyz/docs/stellar" target="_blank" rel="noreferrer">Wallet por Cavos</a>
      <a href="https://docs.trustlesswork.com" target="_blank" rel="noreferrer">Escrow por Trustless Work</a>
      {contractUrl && <a className="mono" href={contractUrl} target="_blank" rel="noreferrer">Contrato: {escrowId}</a>}
    </header>
  );
}

function useWitnessPolling(apiUrl: string, cleanId: string) {
  const [witness, setWitness] = useState<WitnessState | null>(null);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    if (!CONTRACT_ID.test(cleanId)) { setWitness(null); return; }
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      fetchWitnessApi(apiUrl, cleanId, ctrl.signal).then(setWitness).catch(() => { if (!ctrl.signal.aborted) setWitness(null); });
    }, 200);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [apiUrl, cleanId, tick]);
  return { witness, refresh };
}

export function Dashboard({ webConfig, fundConfig }: { webConfig: WebConfig; fundConfig: FundWebConfig }) {
  const [escrowId, setEscrowId] = useState(fundConfig.escrowContractId);
  const [lastRun, setLastRun] = useState<AgentRunResult | null>(null);
  const cleanId = escrowId.trim();
  const { witness, refresh } = useWitnessPolling(fundConfig.apiUrl, cleanId);
  useEffect(() => { setLastRun(null); }, [cleanId]);

  return (
    <>
      <TopBar escrowId={cleanId} />
      <div className="grid3">
        <div className="col">
          <section className="card">
            <div className="row">
              <label htmlFor="escrow-input"><strong>Escrow:</strong></label>
              <input id="escrow-input" value={escrowId} onChange={(e) => setEscrowId(e.target.value)} placeholder="Contract ID (C...)" style={{ flex: 1 }} />
            </div>
          </section>
          <TreasuryPanel config={webConfig} fundConfig={{ ...fundConfig, escrowContractId: cleanId }} onEscrowChange={refresh} />
          {witness && <MilestonesCard milestones={witness.escrow.milestones} />}
        </div>
        <AgentColumn apiUrl={fundConfig.apiUrl} escrowId={cleanId} supplierPubkey={fundConfig.roles.supplier} scale={fundConfig.scale} lastRun={lastRun} onRunComplete={setLastRun} onStatusChange={refresh} />
        <GateColumn lastRun={lastRun} witness={witness} onRefresh={refresh} />
      </div>
    </>
  );
}
