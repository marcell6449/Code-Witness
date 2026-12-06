'use client';
// Acciones sobre el escrow y el hito elegido (F-12). REVISIÓN HUMANA: firmas y pagos.
// Firmar exige wallet; disputar no firma en el navegador. Los motivos de bloqueo salen de lib/controls.ts.
import type { MilestoneView } from '@code-witness/contracts';
import { createXdrGuard } from '@code-witness/core/xdr-guard';
import { useMemo, useState } from 'react';
import { createApiClient } from '../lib/api-client.ts';
import type { WebConfig } from '../lib/config.ts';
import { coApproveButton, disputeButton, fundButton, policyIsActive, type ButtonState } from '../lib/controls.ts';
import type { EscrowConfig } from '../lib/escrow-config.ts';
import type { HumanDeps } from '../lib/human-flow.ts';
import { confirmPending, openDispute, registerSkill, reviewCoApproval, reviewFund, type CavosStellar, type Pending, type Prepared, type SigningContext } from '../lib/treasury-actions.ts';
import type { WitnessState } from '../lib/witness-state.ts';
import { ActionButton } from './action-button.tsx';
import { ConfirmPanel } from './confirm-panel.tsx';
import type { Operations } from './use-operations.ts';

export interface EscrowActionsProps { wallet: CavosStellar | null; web: WebConfig; cfg: EscrowConfig; ops: Operations; witness: WitnessState; selected: number }

interface Flow { deps: HumanDeps; pending: Pending | null; setPending: (p: Pending | null) => void; signing: SigningContext | null; blocked: boolean }

function useFlow({ wallet, web, cfg, ops }: EscrowActionsProps): Flow {
  const deps = useMemo<HumanDeps>(() => {
    const apiDeps = { apiUrl: cfg.apiUrl, fetch: (input: string | URL | Request, init?: RequestInit) => fetch(input, init) };
    return { apiDeps, api: createApiClient(apiDeps), guard: createXdrGuard() };
  }, [cfg.apiUrl]);
  const [pending, setPending] = useState<Pending | null>(null);
  const signing = wallet === null ? null : { wallet, web, cfg, deps };
  return { deps, pending, setPending, signing, blocked: ops.busy !== null || pending !== null };
}

function states({ wallet, witness, selected }: EscrowActionsProps, blocked: boolean) {
  const milestones = witness.view?.escrow.milestones ?? [];
  const milestone: MilestoneView | null = milestones.find((m) => m.index === selected) ?? null;
  const base = { ready: witness.status === 'ready', busy: blocked };
  const sign: ButtonState = wallet === null ? { enabled: false, reason: 'entra con Cavos para firmar' } : { enabled: !blocked, reason: blocked ? 'hay otra operación en curso' : null };
  return {
    sign, fund: fundButton({ ...base, wallet: wallet !== null, milestones }),
    coApprove: coApproveButton({ ...base, milestone, treasury: wallet?.address ?? null, policyActive: policyIsActive(witness.view) }),
    dispute: disputeButton({ ...base, milestone }),
  };
}

const prepared = (flow: Flow, ops: Operations, label: string, task: (c: SigningContext) => Promise<Prepared>) => () => {
  const signing = flow.signing;
  if (signing === null) return;
  void ops.run(label, async () => { const { pending, message } = await task(signing); flow.setPending(pending); return message; });
};

function Buttons({ props, flow }: { props: EscrowActionsProps; flow: Flow }) {
  const { ops, cfg, selected } = props;
  const state = states(props, flow.blocked);
  const hito = selected + 1;
  const sign = () => { const c = flow.signing; if (c !== null) void ops.run('Firmar SKILL.md', () => registerSkill(c)); };
  const dispute = () => void ops.run(`Disputar hito ${hito}`, () => openDispute(flow.deps, { escrowId: cfg.escrowId, milestoneIndex: selected }));
  return (
    <div className="actions">
      <ActionButton id="sign-skill" label="Firmar SKILL.md" detail="registra la política con Cavos" state={state.sign} onClick={sign} />
      <ActionButton id="fund" label="Firmar y fondear" detail="valida el XDR y pide confirmación" state={state.fund} onClick={prepared(flow, ops, 'Validar fondeo', reviewFund)} />
      <ActionButton id="co-approve" label={`Co-aprobar hito ${hito}`} detail="recibo humano y aprobación on-chain" state={state.coApprove} onClick={prepared(flow, ops, `Validar co-aprobación del hito ${hito}`, (c) => reviewCoApproval(c, selected))} />
      <ActionButton id="dispute" label={`Disputar hito ${hito}`} detail="el servidor exige un bloqueo previo de la compuerta" state={state.dispute} onClick={dispute} />
    </div>
  );
}

export function EscrowActions(props: EscrowActionsProps) {
  const flow = useFlow(props);
  const confirm = () => {
    const { pending, signing } = flow;
    if (pending === null || signing === null) return;
    void props.ops.run('Firmar y enviar', () => { flow.setPending(null); return confirmPending(pending, signing); });
  };
  return (
    <section className="card" aria-label="Acciones sobre el escrow">
      <h3>Acciones · hito {props.selected + 1} elegido</h3>
      <Buttons props={props} flow={flow} />
      {flow.pending && <ConfirmPanel pending={flow.pending} busy={props.ops.busy !== null} onConfirm={confirm} onCancel={() => flow.setPending(null)} />}
    </section>
  );
}
