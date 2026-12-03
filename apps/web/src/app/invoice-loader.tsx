/** @jsxRuntime automatic */
// Facturas que escribe scripts/supplier.ts (scripts/out/invoice-<escrow>-m<N>.json). Se quedan en el navegador.
import type { MilestoneView } from '@code-witness/contracts';
import { loadedInvoice, type Invoice } from '../lib/invoices.ts';

export function InvoiceLoader({ milestones, invoices, onFiles }: { milestones: MilestoneView[]; invoices: Invoice[]; onFiles: (files: File[]) => void }) {
  return (
    <section className="card" aria-label="Facturas del proveedor">
      <h3>Facturas del proveedor</h3>
      <label>
        Cargar archivos (scripts/out/invoice-…json)
        <input type="file" accept=".json,application/json" multiple disabled={milestones.length === 0}
          onChange={(event) => { onFiles(Array.from(event.target.files ?? [])); event.target.value = ''; }} />
      </label>
      <p className="line">
        {milestones.map((m) => <span key={m.index}>{loadedInvoice(invoices, m) === null ? '○' : '✓'} Hito {m.index + 1}: {loadedInvoice(invoices, m) === null ? 'sin factura' : 'cargada'}</span>)}
      </p>
    </section>
  );
}
