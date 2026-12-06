// Un hito on-chain → lo que se ve en la lista.
import type { MilestoneView } from '@code-witness/contracts';

export type Tone = 'good' | 'bad' | 'warn' | 'neutral';
export interface MilestoneState { label: string; tone: Tone }

export const COMPLETED = 'completed';
/** El hito de alto valor exige dos aprobaciones on-chain (CLAUDE.md §5): lo dice el escrow, no el navegador. */
export const HIGH_VALUE_TARGET = 2;

export function milestoneState(m: MilestoneView): MilestoneState {
  if (m.released) return { label: 'Pagado', tone: 'good' };
  if (m.resolved) return { label: 'Disputa resuelta', tone: 'neutral' };
  if (m.disputed) return { label: 'En disputa', tone: 'bad' };
  if (m.status === COMPLETED) return { label: 'Completado', tone: 'warn' };
  return { label: `Pendiente (${m.status || 'sin estado'})`, tone: 'neutral' };
}

export const approvalsText = (m: MilestoneView): string => `${m.approvedBy.length}/${m.approvalsTarget}`;

const HEAD = 8;
export const short = (value: string): string => (value.length > HEAD * 2 + 1 ? `${value.slice(0, HEAD)}…${value.slice(-HEAD)}` : value || '—');
