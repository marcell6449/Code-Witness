// La última corrida lanzada desde esta página. Al empezar otra se descarta el resultado anterior.
import type { RunOutcome } from './run-result.ts';

export type LastRun = { label: string; milestoneIndex: number } & (
  | { status: 'running' }
  | { status: 'done'; outcome: RunOutcome }
  | { status: 'failed'; error: string }
);
