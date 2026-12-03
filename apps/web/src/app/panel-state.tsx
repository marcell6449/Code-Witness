/** @jsxRuntime automatic */
// Estados comunes de los paneles que leen la API: cargando y fallo (con aviso de datos desactualizados).
import { txUrl } from '../lib/horizon.ts';
import { short } from '../lib/milestone-view.ts';
import type { WitnessState } from '../lib/witness-state.ts';

export function PanelState({ witness }: { witness: WitnessState }) {
  if (witness.status === 'loading') return <p>Cargando datos de la API…</p>;
  if (witness.status === 'ready') return null;
  const stale = witness.view ? ' Lo que se ve abajo está desactualizado.' : '';
  return <p className="error" role="alert">✗ No se pudo leer la API. {witness.error}{stale}</p>;
}

export function TxLink({ hash, label }: { hash: string | null | undefined; label?: string }) {
  const url = txUrl(hash);
  if (url === null) return <span>sin transacción</span>;
  return <a href={url} target="_blank" rel="noreferrer">{label ?? <code>{short(hash ?? '')}</code>}</a>;
}
