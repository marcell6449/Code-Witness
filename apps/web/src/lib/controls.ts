// Qué botones se habilitan y por qué no. REVISIÓN HUMANA: pagos. Fail-closed: sin datos al día, con otra
// operación en curso o ante cualquier duda, deshabilitado. El servidor y la compuerta vuelven a comprobar todo.
import type { MilestoneView } from '@code-witness/contracts';
import { COMPLETED, HIGH_VALUE_TARGET } from './milestone-view.ts';
import type { WitnessView } from './witness.ts';

export interface ButtonState { enabled: boolean; reason: string | null }

const ENABLED: ButtonState = { enabled: true, reason: null };
const HEX64 = /^[0-9a-f]{64}$/;

type Rule = [blocked: boolean, reason: string];

function decide(rules: Rule[]): ButtonState {
  const failed = rules.find(([blocked]) => blocked);
  return failed ? { enabled: false, reason: failed[1] } : ENABLED;
}

const base = (ready: boolean, busy: boolean): Rule[] => [[busy, 'hay otra operación en curso'], [!ready, 'sin datos al día de la API']];
const closed = (m: MilestoneView): Rule[] => [[m.released, 'el hito ya está pagado'], [m.resolved, 'la disputa del hito ya se resolvió']];

/** Hay firma de la tesorería y el SKILL.md que hay en el servidor es ese mismo. */
export const policyIsActive = (view: WitnessView | null): boolean => view !== null && view.policy !== null && view.skill?.matchesPolicy === true;

export interface CoApproveInput { ready: boolean; busy: boolean; milestone: MilestoneView | null; treasury: string | null; policyActive: boolean }

export function coApproveButton({ ready, busy, milestone: m, treasury, policyActive }: CoApproveInput): ButtonState {
  if (m === null) return { enabled: false, reason: 'elige un hito' };
  return decide([
    ...base(ready, busy), ...closed(m),
    [m.approvalsTarget !== HIGH_VALUE_TARGET, 'solo los hitos de alto valor (2 aprobaciones) se co-aprueban'],
    [treasury === null, 'entra con Cavos para firmar'], [!policyActive, 'no hay política activa que coincida con SKILL.md'],
    [m.disputed, 'el hito está en disputa'], [m.status !== COMPLETED, 'el proveedor aún no completó el hito'],
    [!HEX64.test(m.evidence), 'el hito no tiene evidencia on-chain'],
    [treasury !== null && m.approvedBy.includes(treasury), 'la tesorería ya aprobó'],
    [m.approvedBy.length >= m.approvalsTarget, 'no quedan aprobaciones pendientes'],
  ]);
}

export interface DisputeInput { ready: boolean; busy: boolean; milestone: MilestoneView | null }

export function disputeButton({ ready, busy, milestone: m }: DisputeInput): ButtonState {
  if (m === null) return { enabled: false, reason: 'elige un hito' };
  return decide([...base(ready, busy), ...closed(m), [m.disputed, 'el hito ya está en disputa']]);
}

export interface FundInput { ready: boolean; busy: boolean; wallet: boolean; milestones: MilestoneView[] }

export function fundButton({ ready, busy, wallet, milestones }: FundInput): ButtonState {
  return decide([
    ...base(ready, busy), [!wallet, 'entra con Cavos para firmar'], [milestones.length === 0, 'el escrow no tiene hitos'],
    [milestones.some((m) => m.released), 'el escrow ya liberó pagos: no se vuelve a fondear'],
  ]);
}

export interface AgentInput { ready: boolean; busy: boolean; milestone: MilestoneView | null; invoiceLoaded: boolean; attack: boolean; demoMode: boolean | null }

export function agentButton({ ready, busy, milestone: m, invoiceLoaded, attack, demoMode }: AgentInput): ButtonState {
  if (m === null) return { enabled: false, reason: ready ? 'el hito no existe en el escrow' : 'sin datos al día de la API' };
  return decide([
    ...base(ready, busy), [attack && demoMode !== true, 'la API no está en DEMO_MODE'], ...closed(m),
    [!invoiceLoaded, `carga la factura del hito ${m.index + 1}`],
  ]);
}

/** Restaurar no depende de los datos del escrow: debe poder hacerse aunque la lectura falle. */
export function restoreButton({ busy, demoMode }: { busy: boolean; demoMode: boolean | null }): ButtonState {
  return decide([[busy, 'hay otra operación en curso'], [demoMode === null, 'no se sabe si la API está en DEMO_MODE'], [demoMode === false, 'la API no está en DEMO_MODE']]);
}
