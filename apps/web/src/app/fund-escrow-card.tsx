'use client';
// Fondeo de escrow con validación real xdr-guard V1-V6, revisión V9 fail-closed, Cavos signXdr, V10 y fee-bump RPC.
import { useEffect, useRef, useState } from 'react';
import { buildFundTx, sponsorAndSubmitTx, type SubmittedTx } from '../lib/api-client.ts';
import type { FundWebConfig, WebConfig } from '../lib/config.ts';
import {
  buildFundExpectedFromConfig, decodeFundSummary, validateBeforeSign, verifySignedPreservesBody,
  type FundSummary, type GuardOutcome,
} from '../lib/fund-xdr.ts';
import { safeStellarExpertUrl } from '../lib/horizon.ts';

export interface FundWallet {
  address: string;
  controlAddress?: string;
  status: string;
  signXdr: (xdr: string) => Promise<string>;
}

interface PendingReview { escrowId: string; unsignedXdr: string; summary: FundSummary; guard: GuardOutcome }

function ReviewBox({ pending, busy, ready, onConfirm, onCancel }: {
  pending: PendingReview; busy: boolean; ready: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  const rejectedDetail = pending.guard.status === 'rejected' && !pending.guard.check.ok ? pending.guard.check.detail : null;
  return (
    <div className="card">
      <p><strong>Confirmación V9 — Validación:</strong> {pending.guard.label}</p>
      {rejectedDetail && <p className="error" role="alert">Bloqueado ({pending.guard.label}): {rejectedDetail}</p>}
      <dl>
        <dt>Acción</dt><dd>{pending.summary.functionName}</dd>
        <dt>Contrato</dt><dd className="mono">{pending.summary.contractId}</dd>
        <dt>Origen (Tesorería)</dt><dd className="mono">{pending.summary.source}</dd>
        <dt>Monto total</dt><dd>{pending.summary.amountUsdc} USDC</dd>
        <dt>Comisión máxima</dt><dd>{pending.summary.feeStroops} stroops</dd>
      </dl>
      {pending.summary.milestones.map((m, i) => (
        <div key={i} className="milestone-row">
          <span>Hito {i + 1}: {m.amountUsdc} USDC ({m.approvalsTarget} firma{m.approvalsTarget > 1 ? 's' : ''})</span>
          <span className="mono">{m.receiver.slice(0, 8)}…{m.receiver.slice(-6)}</span>
        </div>
      ))}
      <div className="row">
        <button type="button" className="primary" onClick={onConfirm} disabled={busy || !ready || pending.guard.status !== 'validated'}>Confirmar y firmar con Cavos</button>
        <button type="button" onClick={onCancel} disabled={busy}>Cancelar</button>
      </div>
    </div>
  );
}

function SubmittedResult({ result }: { result: SubmittedTx }) {
  const href = safeStellarExpertUrl('tx', result.hash);
  const ok = result.status === 'SUCCESS';
  return (
    <p className={ok ? 'ok' : 'error'} role={ok ? undefined : 'alert'}>
      Estado: {result.status} · innerHash:{' '}
      {href ? <a className="mono" href={href} target="_blank" rel="noreferrer">{result.hash}</a> : <span className="mono">{result.hash}</span>}
    </p>
  );
}

async function prepareFundReview(webConfig: WebConfig, fundConfig: FundWebConfig, wallet: FundWallet, escrowId: string): Promise<PendingReview> {
  const cleanId = escrowId.trim();
  const control = wallet.controlAddress ?? '';
  const { unsignedXdr } = await buildFundTx(fundConfig.apiUrl, { escrowId: cleanId, signer: wallet.address, amount: fundConfig.defaultAmount });
  const summary = decodeFundSummary(unsignedXdr);
  const expected = buildFundExpectedFromConfig(unsignedXdr, webConfig, fundConfig, cleanId, wallet.address, control);
  const guard = await validateBeforeSign(unsignedXdr, expected, { horizonUrl: webConfig.horizonUrl });
  return { escrowId: cleanId, unsignedXdr, summary, guard };
}

function useFundFlow(wallet: FundWallet, webConfig: WebConfig, fundConfig: FundWebConfig, onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingReview | null>(null);
  const [submitted, setSubmitted] = useState<SubmittedTx | null>(null);
  const lockRef = useRef(false);

  const run = async (fn: () => Promise<void>) => {
    if (lockRef.current) return;
    lockRef.current = true; setBusy(true); setError(null);
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { lockRef.current = false; setBusy(false); }
  };

  const build = (escrowId: string) => run(async () => {
    setSubmitted(null);
    setPending(await prepareFundReview(webConfig, fundConfig, wallet, escrowId));
  });

  const signAndSend = () => run(async () => {
    if (!pending || pending.guard.status !== 'validated') return;
    const control = wallet.controlAddress ?? '';
    const signedXdr = await wallet.signXdr(pending.unsignedXdr);
    verifySignedPreservesBody(pending.unsignedXdr, signedXdr, control);
    const out = await sponsorAndSubmitTx(fundConfig.apiUrl, { action: 'fund', escrowId: pending.escrowId, signedXdr });
    setSubmitted(out); setPending(null);
    if (out.status === 'SUCCESS') onDone();
  });

  return { busy, error, pending, submitted, build, signAndSend, cancel: () => setPending(null) };
}

export function FundEscrowCard({ wallet, webConfig, fundConfig, onDone }: {
  wallet: FundWallet; webConfig: WebConfig; fundConfig: FundWebConfig; onDone: () => void;
}) {
  const flow = useFundFlow(wallet, webConfig, fundConfig, onDone);
  const escrowId = fundConfig.escrowContractId.trim();
  useEffect(() => { flow.cancel(); }, [escrowId, fundConfig.defaultAmount, wallet.address]);
  return (
    <section className="card">
      <h3>Fondear escrow (Cavos + fee-bump)</h3>
      <div className="row">
        <span>Total fijado ({fundConfig.scale}): <strong>{fundConfig.defaultAmount} USDC</strong></span>
        <button type="button" onClick={() => flow.build(escrowId)} disabled={flow.busy || !escrowId || wallet.status !== 'ready'}>Construir y validar fondeo</button>
      </div>
      {flow.pending && <ReviewBox pending={flow.pending} busy={flow.busy} ready={wallet.status === 'ready'} onConfirm={flow.signAndSend} onCancel={flow.cancel} />}
      {flow.error && <p className="error" role="alert">{flow.error}</p>}
      {flow.submitted && <SubmittedResult result={flow.submitted} />}
    </section>
  );
}
