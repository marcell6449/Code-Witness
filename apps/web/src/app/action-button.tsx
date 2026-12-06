/** @jsxRuntime automatic */
// Botón con su motivo a la vista: deshabilitado siempre dice por qué. Los de ataque van rotulados DEMO.
import type { ButtonState } from '../lib/controls.ts';

export interface ActionProps { id: string; label: string; detail: string; state: ButtonState; demo?: boolean; onClick: () => void }

export function ActionButton({ id, label, detail, state, demo, onClick }: ActionProps) {
  return (
    <div className="action">
      <button type="button" data-action={id} disabled={!state.enabled} onClick={onClick}>
        {demo && <span className="demo">DEMO</span>} {label}
      </button>
      <small>{state.reason ?? detail}</small>
    </div>
  );
}
