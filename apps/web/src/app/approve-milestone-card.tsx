'use client';
// Co-aprobación humana con Cavos (hito de alto valor 2/2) con validación campo por campo (§8) y botón de disputa.
import { useState } from 'react';
import { buildApproveTx, getHumanChallengeApi, openDisputeApi, submitHumanApprovalApi, type SubmittedTx } from '../lib/api-client.ts';
import { formatMessageFixture, parseHumanApprovalChallenge, type HumanChallengeView } from '../lib/cavos-signing.ts';
import { netAfterTwFee } from '../lib/demo-presets.ts';
import { decodeApproveSummary, verifySignedPreservesBody, type ApproveSummary } from '../lib/fund-xdr.ts';
import { stellarExpertUrl } from '../lib/horizon.ts';

export interface ApprovalWallet {
  address: string;
  status: string;
  signMessage: (message: string) => Promise<{ signature: Uint8Array; publicKey: string; curve?: string }>;
  signXdr: (xdr: string) => Promise<string>;
}

interface PendingApproval { canonical: string; challenge: HumanChallengeView; unsignedXdr: string; summary: ApproveSummary }

function ApproveReview({ pending, busy, onConfirm, onCancel }: {
  pending: PendingApproval; busy: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  return (
    <div className="card">
      <p><strong>Confirmación V9 — Aprobar hito {pending.challenge.milestoneIndex + 1}</strong></p>
      <dl>
        <dt>Acción</dt><dd>{pending.summary.functionName}</dd>
        <dt>Contrato</dt><dd className="mono">{pending.summary.contractId}</dd>
        <dt>Receptor</dt><dd className="mono">{pending.challenge.receiver}</dd>
        <dt>Monto (neto 0.3 %)</dt><dd>{pending.challenge.amount} USDC ({netAfterTwFee(pending.challenge.amount)} neto)</dd>
        <dt>Factura SHA-256</dt><dd className="mono">{pending.challenge.invoiceHash.slice(0, 16)}…</dd>
        <dt>Comisión</dt><dd>{pending.summary.feeStroops} stroops</dd>
      </dl>
      <div className="row">
        <button type="button" className="primary" onClick={onConfirm} disabled={busy}>Firmar recibo + aprobar</button>
        <button type="button" onClick={onCancel} disabled={busy}>Cancelar</button>
      </div>
    </div>
  );
}

async function executeApproval(wallet: ApprovalWallet, apiUrl: string, pending: PendingApproval) {
  const msgSig = formatMessageFixture(pending.canonical, await wallet.signMessage(pending.canonical));
  const signedXdr = await wallet.signXdr(pending.unsignedXdr);
  verifySignedPreservesBody(pending.unsignedXdr, signedXdr, msgSig.publicKey);
  return submitHumanApprovalApi(apiUrl, { canonical: pending.canonical, signature: msgSig.signatureBase64, controlPubkey: msgSig.publicKey, signedXdr });
}

function useApprovalActions(wallet: ApprovalWallet, apiUrl: string, escrowId: string, onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingApproval | null>(null);
  const [result, setResult] = useState<(SubmittedTx & { receiptId?: number }) | null>(null);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };

  const prepare = (milestoneIndex: number) => run(async () => {
    setResult(null);
    const [rawChallenge, built] = await Promise.all([
      getHumanChallengeApi(apiUrl, escrowId, milestoneIndex),
      buildApproveTx(apiUrl, { escrowId, milestoneIndex, signer: wallet.address }),
    ]);
    const challenge = parseHumanApprovalChallenge(rawChallenge.canonical, { escrowId, milestoneIndex });
    setPending({ canonical: rawChallenge.canonical, challenge, unsignedXdr: built.unsignedXdr, summary: decodeApproveSummary(built.unsignedXdr) });
  });

  const confirm = () => run(async () => {
    if (!pending) return;
    setResult(await executeApproval(wallet, apiUrl, pending));
    setPending(null); onDone();
  });

  const dispute = (milestoneIndex: number) => run(async () => {
    setResult({ hash: (await openDisputeApi(apiUrl, { escrowId, milestoneIndex })).hash, status: 'SUCCESS' });
    onDone();
  });

  return { busy, error, pending, result, prepare, confirm, dispute, cancel: () => setPending(null) };
}

export function ApproveAndDisputeCard({ wallet, apiUrl, escrowId, onDone }: {
  wallet: ApprovalWallet; apiUrl: string; escrowId: string; onDone: () => void;
}) {
  const act = useApprovalActions(wallet, apiUrl, escrowId, onDone);
  const disabled = act.busy || !escrowId || wallet.status !== 'ready';
  return (
    <section className="card">
      <h3>Co-aprobación (Hito 3) y Disputa (Hito 2)</h3>
      <div className="row">
        <button type="button" onClick={() => act.prepare(2)} disabled={disabled}>Co-aprobar Hito 3 (Cavos 1/2)</button>
        <button type="button" className="danger" onClick={() => act.dispute(1)} disabled={act.busy || !escrowId}>Disputar Hito 2</button>
      </div>
      {act.pending && <ApproveReview pending={act.pending} busy={act.busy} onConfirm={act.confirm} onCancel={act.cancel} />}
      {act.error && <p className="error" role="alert">{act.error}</p>}
      {act.result && (
        <p className="ok">
          Confirmado ({act.result.status}): <a className="mono" href={stellarExpertUrl('tx', act.result.hash)} target="_blank" rel="noreferrer">{act.result.hash}</a>
        </p>
      )}
    </section>
  );
}
