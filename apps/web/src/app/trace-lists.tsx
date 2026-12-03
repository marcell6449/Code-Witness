/** @jsxRuntime automatic */
// F-11: memorias, recibos, auditoría y anclajes del hito elegido, tal como los guarda apps/api. Solo lectura.
import type { ReactNode } from 'react';
import { ruleText } from '../lib/gate-lights.ts';
import { short } from '../lib/milestone-view.ts';
import type { AnchorView, AuditView, MemoryView, ReceiptView, WitnessView } from '../lib/witness.ts';
import { TxLink } from './panel-state.tsx';

const RECENT = 6;

const newest = <T extends { id: number }>(rows: T[]): T[] => [...rows].sort((a, b) => b.id - a.id).slice(0, RECENT);

function Block<T extends { id: number }>({ title, rows, empty, render }: { title: string; rows: T[]; empty: string; render: (row: T) => ReactNode }) {
  return (
    <section className="card" aria-label={title}>
      <h3>{title} ({rows.length})</h3>
      {rows.length === 0 ? <p>{empty}</p> : <ul className="list">{newest(rows).map((row) => <li key={row.id} className="row-item">{render(row)}</li>)}</ul>}
    </section>
  );
}

const memory = (m: MemoryView): ReactNode => (
  <><span>#{m.globalSeq} {m.kind}</span><span className="badge neutral">origen: {m.source}</span><span>{m.anchored ? '✓ anclada' : '○ sin anclar'}</span></>
);

const receiptUse = (r: ReceiptView): string => (r.consumed ? 'consumido' : r.reserved ? 'reservado' : 'sin usar');

const receipt = (r: ReceiptView): ReactNode => (
  <>
    <span>{r.kind}</span><span className={`badge ${r.result === 'approved' ? 'good' : 'bad'}`}>{r.result === 'approved' ? '✓' : '✗'} {r.result}</span>
    <span>{receiptUse(r)} · {r.anchored ? 'anclado' : 'sin anclar'} · vence {r.expiresAt}</span>
  </>
);

const audit = (a: AuditView): ReactNode => (
  <>
    <span>{a.at}</span><span>{a.action}</span><span className="badge neutral">{a.result === 'approved' ? '✓ aprobado' : '✗ bloqueado'}</span>
    {a.codes.map((code, i) => <span key={`${code}-${i}`}><code>{code}</code> {ruleText(code)}</span>)}
  </>
);

const anchor = (a: AnchorView): ReactNode => (
  <><span>MEMO_HASH <code>{short(a.merkleRoot)}</code></span><span>{a.status}</span><TxLink hash={a.txHash} /></>
);

export function TraceLists({ view, milestoneIndex }: { view: WitnessView; milestoneIndex: number }) {
  const of = <T extends { milestoneIndex: number }>(rows: T[]): T[] => rows.filter((row) => row.milestoneIndex === milestoneIndex);
  const hito = `hito ${milestoneIndex + 1}`;
  return (
    <>
      <Block title={`Memorias del ${hito}`} rows={of(view.memories)} empty="Sin memorias." render={memory} />
      <Block title={`Recibos del ${hito}`} rows={of(view.receipts)} empty="Sin recibos." render={receipt} />
      <Block title={`Auditoría del ${hito}`} rows={of(view.audits)} empty="Sin registros." render={audit} />
      <Block title="Anclajes en Stellar" rows={view.anchors} empty="Aún no hay anclajes." render={anchor} />
    </>
  );
}
