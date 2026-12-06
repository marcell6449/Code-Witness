// La factura la escribe scripts/supplier.ts (otra parte, con su llave) y no hay tabla de facturas: el
// operador carga el archivo y se asigna al hito cuya evidencia on-chain es su SHA-256. Antifraude lo recalcula.
import type { MilestoneView } from '@code-witness/contracts';

export interface Invoice { milestoneIndex: number; hash: string; raw: string }

export async function sha256Hex(content: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(content));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function assignInvoice(raw: string, milestones: MilestoneView[]): Promise<Invoice | null> {
  const hash = await sha256Hex(raw);
  const match = milestones.find((m) => m.evidence === hash);
  return match ? { milestoneIndex: match.index, hash, raw } : null;
}

/** La factura cargada que sigue siendo la evidencia on-chain del hito; null si el proveedor la cambió. */
export function loadedInvoice(invoices: Invoice[], milestone: MilestoneView | null): string | null {
  return invoices.find((i) => i.milestoneIndex === milestone?.index && i.hash === milestone.evidence)?.raw ?? null;
}
