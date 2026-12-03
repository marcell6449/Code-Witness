// Estado de la lectura de witness. Tras un fallo los datos quedan como desactualizados: se ven, pero
// ningún botón que dependa de ellos se habilita.
import type { WitnessView } from './witness.ts';

export type WitnessState =
  | { status: 'loading'; view: null; error: null }
  | { status: 'ready'; view: WitnessView; error: null }
  | { status: 'error'; view: WitnessView | null; error: string };

export const initialWitness: WitnessState = { status: 'loading', view: null, error: null };

export function nextWitness(previous: WitnessState, event: { view: WitnessView } | { error: string }): WitnessState {
  return 'view' in event ? { status: 'ready', view: event.view, error: null } : { status: 'error', view: previous.view, error: event.error };
}
