'use client';
// Corridas del agente, ataques de la demo y facturas cargadas.
import { useState } from 'react';
import { verdictOf } from '../lib/gate-lights.ts';
import { assignInvoice, loadedInvoice, type Invoice } from '../lib/invoices.ts';
import type { LastRun } from '../lib/last-run.ts';
import { failureText } from '../lib/operations.ts';
import { runScenario, SCENARIOS, type ScenarioId } from '../lib/scenarios.ts';
import type { AttackName, UiApi } from '../lib/ui-api.ts';
import type { WitnessState } from '../lib/witness-state.ts';
import type { Operations } from './use-operations.ts';

export interface AgentContext { api: UiApi; escrowId: string; ops: Operations; witness: WitnessState; select: (index: number) => void }

const milestonesOf = (witness: WitnessState) => witness.view?.escrow.milestones ?? [];

function useInvoices({ ops, witness }: AgentContext) {
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const addFiles = async (files: File[]): Promise<void> => {
    const rejected: string[] = [];
    for (const file of files) {
      const invoice = await assignInvoice(await file.text(), milestonesOf(witness));
      if (invoice === null) rejected.push(file.name);
      else setInvoices((list) => [...list.filter((i) => i.milestoneIndex !== invoice.milestoneIndex), invoice]);
    }
    if (rejected.length > 0) ops.report({ ok: false, text: `Factura rechazada: ${rejected.join(', ')} no coincide con la evidencia on-chain de ningún hito` });
  };
  return { invoices, addFiles };
}

export function useAgent(c: AgentContext) {
  const [run, setRun] = useState<LastRun | null>(null);
  const { invoices, addFiles } = useInvoices(c);
  const start = (label: string, milestoneIndex: number, attack: AttackName | null) => {
    const raw = loadedInvoice(invoices, milestonesOf(c.witness).find((m) => m.index === milestoneIndex) ?? null);
    if (raw === null) return;
    void c.ops.run(label, async () => {
      c.select(milestoneIndex);
      setRun({ label, milestoneIndex, status: 'running' });
      try {
        const outcome = await runScenario(c.api, { escrowId: c.escrowId, milestoneIndex }, attack, raw);
        setRun({ label, milestoneIndex, status: 'done', outcome });
        return verdictOf(outcome.gate, outcome.stop).title;
      } catch (error) {
        setRun({ label, milestoneIndex, status: 'failed', error: failureText(label, error) });
        throw error;
      }
    });
  };
  const scenario = (id: ScenarioId) => start(SCENARIOS[id].label, SCENARIOS[id].milestoneIndex, SCENARIOS[id].attack);
  return { run, invoices, addFiles, scenario, process: (index: number) => start(`Hito ${index + 1}`, index, null) };
}

export function restoreSkill({ api, escrowId, ops }: AgentContext, milestoneIndex: number): void {
  void ops.run('Restaurar SKILL.md', async () => {
    await api.attack('skill-restore', { escrowId, milestoneIndex });
    return 'SKILL.md restaurado';
  });
}
