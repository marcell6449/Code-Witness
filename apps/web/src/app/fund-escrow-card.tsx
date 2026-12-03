'use client';
// Fondeo de escrow con validación decodificada V9, Cavos signXdr, verificación V10 y fee-bump RPC.
import { useEffect, useRef, useState } from 'react';
import { buildFundTx, sponsorAndSubmitTx, type SubmittedTx } from '../lib/api-client.ts';
import type { FundWebConfig, WebConfig } from '../lib/config.ts';
import { decodeFundSummary, validateFundBeforeSign, verifySignedPreservesBody, type FundSummary, type GuardOutcome } from '../lib/fund-xdr.ts';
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
  return (
    <div className="card">
      <p><strong>Confirmación V9 — Validación:</strong> {pending.guard.label}</p>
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
        <button type="button" className="primary" onClick={onConfirm} disabled={busy || !ready || pending.guard.status === 'rejected'}>Confirmar y firmar con Cavos</button>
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

async function prepareFundReview(apiUrl: string, horizonUrl: string, walletAddress: string, escrowId: string, amount: string): Promise<PendingReview> {
  const cleanId = escrowId.trim();
  const { unsignedXdr } = await buildFundTx(apiUrl, { escrowId: cleanId, signer: walletAddress, amount: amount.trim() });
  const summary = decodeFundSummary(unsignedXdr);
  if (summary.contractId !== cleanId || summary.functionName !== 'fund_escrow' || summary.source !== walletAddress) {
    throw new Error('el XDR devuelto no coincide con el contrato, función o cuenta de tesorería');
  }
  const guard = await validateFundBeforeSign(unsignedXdr, null, { horizonUrl });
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

  const build = (escrowId: string, amount: string) => run(async () => {
    setSubmitted(null);
    setPending(await prepareFundReview(fundConfig.apiUrl, webConfig.horizonUrl, wallet.address, escrowId, amount));
  });

  const signAndSend = () => run(async () => {
    if (!pending) return;
    const signedXdr = await wallet.signXdr(pending.unsignedXdr);
    verifySignedPreservesBody(pending.unsignedXdr, signedXdr, wallet.controlAddress);
    const out = await sponsorAndSubmitTx(fundConfig.apiUrl, { action: 'fund', escrowId: pending.escrowId, signedXdr });
    setSubmitted(out); setPending(null);
    if (out.status === 'SUCCESS') onDone();
  });

  return { busy, error, pending, submitted, build, signAndSend, cancel: () => setPending(null) };
}

export function FundEscrowCard({ wallet, webConfig, fundConfig, onDone }: {
  wallet: FundWallet; webConfig: WebConfig; fundConfig: FundWebConfig; onDone: () => void;
}) {
  const [amount, setAmount] = useState(fundConfig.defaultAmount);
  const flow = useFundFlow(wallet, webConfig, fundConfig, onDone);
  const escrowId = fundConfig.escrowContractId.trim();
  useEffect(() => { flow.cancel(); }, [escrowId, amount, wallet.address]);
  return (
    <section className="card">
      <h3>Fondear escrow (Cavos + fee-bump)</h3>
      <div className="row">
        <label htmlFor="fund-amount">USDC:</label>
        <input id="fund-amount" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="1.0000000" style={{ width: 110 }} />
        <button type="button" onClick={() => flow.build(escrowId, amount)} disabled={flow.busy || !escrowId || wallet.status !== 'ready'}>Construir fondeo</button>
      </div>
      {flow.pending && <ReviewBox pending={flow.pending} busy={flow.busy} ready={wallet.status === 'ready'} onConfirm={flow.signAndSend} onCancel={flow.cancel} />}
      {flow.error && <p className="error" role="alert">{flow.error}</p>}
      {flow.submitted && <SubmittedResult result={flow.submitted} />}
    </section>
  );
}
