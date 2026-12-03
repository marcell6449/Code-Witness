'use client';
// F-09: columna Tesorería. Política e hitos se ven sin sesión; firmar exige la wallet de Cavos.
import { useCavos } from '@cavos/kit/react';
import type { WebConfig } from '../lib/config.ts';
import type { EscrowConfig } from '../lib/escrow-config.ts';
import type { CavosStellar } from '../lib/treasury-actions.ts';
import type { WitnessState } from '../lib/witness-state.ts';
import { EscrowActions } from './escrow-actions.tsx';
import { MilestoneList } from './milestone-list.tsx';
import { PolicyCard } from './policy-card.tsx';
import { TreasuryPanel } from './treasury-panel.tsx';
import type { Operations } from './use-operations.ts';

export interface TreasuryColumnProps { web: WebConfig; cfg: EscrowConfig; ops: Operations; witness: WitnessState; selected: number; onSelect: (index: number) => void }

function useSigner(): CavosStellar | null {
  const { isAuthenticated, wallet } = useCavos();
  if (!isAuthenticated || wallet?.chain !== 'stellar' || wallet.status === 'needs-device-approval') return null;
  return wallet;
}

export function TreasuryColumn({ web, cfg, ops, witness, selected, onSelect }: TreasuryColumnProps) {
  const signer = useSigner();
  return (
    <section className="column" aria-label="Tesorería">
      <h2>Tesorería</h2>
      <TreasuryPanel config={web} />
      <section className="card" aria-label="Hitos">
        <h3>Hitos del escrow</h3>
        {witness.view ? <MilestoneList milestones={witness.view.escrow.milestones} selected={selected} onSelect={onSelect} />
          : <p>{witness.status === 'loading' ? 'Cargando hitos…' : 'Sin datos de hitos.'}</p>}
      </section>
      <EscrowActions wallet={signer} web={web} cfg={cfg} ops={ops} witness={witness} selected={selected} />
      <PolicyCard escrowId={cfg.escrowId} witness={witness} />
    </section>
  );
}
