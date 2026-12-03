'use client';
// Tarjeta B06: construir fund -> validar xdr-guard (o SIN VALIDAR) -> confirmar (V9) -> signXdr -> fee-bump RPC.
import { useEffect, useState } from 'react';
import { buildFundTx, sponsorAndSubmitTx, type SubmittedTx } from '../lib/api-client.ts';
import type { FundWebConfig, WebConfig } from '../lib/config.ts';
import { decodeFundSummary, validateFundBeforeSign, verifySignedPreservesBody, type FundSummary, type GuardOutcome } from '../lib/fund-xdr.ts';
import { stellarExpertUrl } from '../lib/horizon.ts';

export interface FundWallet {
  address: string;
  status: string;
  signXdr: (xdr: string) => Promise<string>;
}

interface PendingReview { unsignedXdr: string; summary: FundSummary; guard: GuardOutcome }

function ReviewBox({ pending, busy, onConfirm, onCancel }: {
  pending: PendingReview; busy: boolean; onConfirm: () => void; onCancel: () => void;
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
        <button type="button" className="primary" onClick={onConfirm} disabled={busy || pending.guard.status === 'rejected'}>Confirmar y firmar con Cavos</button>
        <button type="button" onClick={onCancel} disabled={busy}>Cancelar</button>
      </div>
    </div>
  );
}

function SubmittedResult({ result }: { result: SubmittedTx }) {
  return (
    <p className={result.status === 'SUCCESS' ? 'ok' : 'error'}>
      Estado: {result.status} · innerHash:{' '}
      <a className="mono" href={stellarExpertUrl('tx', result.hash)} target="_blank" rel="noreferrer">{result.hash}</a>
    </p>
  );
}

function useFundFlow(wallet: FundWallet, webConfig: WebConfig, fundConfig: FundWebConfig) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingReview | null>(null);
  const [submitted, setSubmitted] = useState<SubmittedTx | null>(null);

  const build = async (escrowId: string, amount: string) => {
    setBusy(true); setError(null); setSubmitted(null);
    try {
      const { unsignedXdr } = await buildFundTx(fundConfig.apiUrl, { escrowId: escrowId.trim(), signer: wallet.address, amount: amount.trim() });
      const guard = await validateFundBeforeSign(unsignedXdr, null, { horizonUrl: webConfig.horizonUrl });
      setPending({ unsignedXdr, summary: decodeFundSummary(unsignedXdr), guard });
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };

  const signAndSend = async () => {
    if (!pending) return;
    setBusy(true); setError(null);
    try {
      const signedXdr = await wallet.signXdr(pending.unsignedXdr);
      verifySignedPreservesBody(pending.unsignedXdr, signedXdr);
      setSubmitted(await sponsorAndSubmitTx(fundConfig.apiUrl, { action: 'fund', escrowId: pending.summary.contractId, signedXdr }));
      setPending(null);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };

  return { busy, error, pending, submitted, build, signAndSend, cancel: () => setPending(null) };
}

export function FundEscrowCard({ wallet, webConfig, fundConfig }: {
  wallet: FundWallet; webConfig: WebConfig; fundConfig: FundWebConfig;
}) {
  const [escrowId, setEscrowId] = useState(fundConfig.escrowContractId);
  const [amount, setAmount] = useState(fundConfig.defaultAmount);
  useEffect(() => { if (fundConfig.escrowContractId) setEscrowId(fundConfig.escrowContractId); }, [fundConfig.escrowContractId]);
  const flow = useFundFlow(wallet, webConfig, fundConfig);
  return (
    <section className="card">
      <h3>Fondear escrow con Cavos + fee-bump (B06)</h3>
      <div className="row">
        <input value={escrowId} onChange={(e) => setEscrowId(e.target.value)} placeholder="Contract ID (C...)" aria-label="Escrow Contract ID" />
        <input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="1.0000000" aria-label="Monto USDC" />
        <button type="button" onClick={() => flow.build(escrowId, amount)} disabled={flow.busy || wallet.status !== 'ready'}>Construir fund</button>
      </div>
      {flow.pending && <ReviewBox pending={flow.pending} busy={flow.busy} onConfirm={flow.signAndSend} onCancel={flow.cancel} />}
      {flow.error && <p className="error" role="alert">{flow.error}</p>}
      {flow.submitted && <SubmittedResult result={flow.submitted} />}
    </section>
  );
}
