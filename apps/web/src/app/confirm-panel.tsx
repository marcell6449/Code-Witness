'use client';
// V9: la persona ve la acción decodificada antes de firmar. Va sobre toda la página para que no quede oculta.
import { shownFields, type Pending } from '../lib/treasury-actions.ts';

export interface ConfirmProps { pending: Pending; busy: boolean; onConfirm: () => void; onCancel: () => void }

export function ConfirmPanel({ pending, busy, onConfirm, onCancel }: ConfirmProps) {
  return (
    <div className="overlay">
      <div className="confirm" role="dialog" aria-modal="true" aria-label="Revisar antes de firmar">
        <h3>Revisar antes de firmar (V1-V8 superadas)</h3>
        <dl>{Object.entries(shownFields(pending)).map(([k, v]) => <div className="pair" key={k}><dt>{k}</dt><dd className="mono">{v}</dd></div>)}</dl>
        <div className="row">
          <button type="button" onClick={onConfirm} disabled={busy}>Confirmar y firmar con Cavos</button>
          <button type="button" onClick={onCancel}>Cancelar</button>
        </div>
      </div>
    </div>
  );
}
