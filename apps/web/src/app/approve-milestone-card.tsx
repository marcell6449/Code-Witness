'use client';
// Co-aprobación humana con Cavos (hito 3, 2/2) con validación de reto y XDR, y botón de disputa.
import { useEffect, useRef, useState } from 'react';
import { buildApproveTx, getHumanChallengeApi, openDisputeApi, submitHumanApprovalApi, type SubmittedTx } from '../lib/api-client.ts';
import { formatMessageFixture, parseHumanApprovalChallenge, SKILL_HASHES, type HumanChallengeView } from '../lib/cavos-signing.ts';
import { safeNetAfterTwFee } from '../lib/demo-presets.ts';
import { decodeApproveSummary, verifySignedPreservesBody, type ApproveSummary } from '../lib/fund-xdr.ts';
import { safeStellarExpertUrl } from '../lib/horizon.ts';

export interface ApprovalWallet {
  address: string;
  status: string;
  signMessage: (message: string) => Promise<{ signature: Uint8Array; publicKey: string; curve?: string }>;
  signXdr: (xdr: string) => Promise<string>;
}

interface PendingApproval { canonical: string; challenge: HumanChallengeView; unsignedXdr: string; summary: ApproveSummary }

function ApproveReview({ pending, busy, ready, onConfirm, onCancel }: {
  pending: PendingApproval; busy: boolean; ready: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  return (
    <div className="card">
      <p><strong>Confirmación V9 — Aprobar hito {pending.challenge.milestoneIndex + 1}</strong></p>
      <dl>
        <dt>Acción</dt><dd>{pending.summary.functionName}</dd>
        <dt>Contrato</dt><dd className="mono">{pending.summary.contractId}</dd>
        <dt>Origen / Hitos</dt><dd className="mono">{pending.summary.source.slice(0, 8)}… · [{pending.summary.milestoneIndexes.join(', ')}]</dd>
        <dt>Receptor</dt><dd className="mono">{pending.challenge.receiver}</dd>
        <dt>Monto (neto 0,3 %)</dt><dd>{pending.challenge.amount} USDC ({safeNetAfterTwFee(pending.challenge.amount)} neto)</dd>
        <dt>Factura SHA-256</dt><dd className="mono">{pending.challenge.invoiceHash.slice(0, 16)}…</dd>
        <dt>Comisión</dt><dd>{pending.summary.feeStroops} stroops</dd>
      </dl>
      <div className="row">
        <button type="button" className="primary" onClick={onConfirm} disabled={busy || !ready}>Firmar recibo + aprobar</button>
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

function assertApproveMatches(summary: ApproveSummary, escrowId: string, walletAddress: string, milestoneIndex: number): void {
  const validIndex = summary.milestoneIndexes.length === 1 && summary.milestoneIndexes[0] === milestoneIndex;
  if (summary.contractId !== escrowId || summary.functionName !== 'approve_milestones' || summary.source !== walletAddress || !validIndex) {
    throw new Error('el XDR de aprobación no coincide con el contrato, cuenta o hito pedido');
  }
}

async function loadPendingApproval(apiUrl: string, cleanId: string, walletAddress: string, milestoneIndex: number, scale: 'rehearsal' | 'final'): Promise<PendingApproval> {
  const [rawChallenge, built] = await Promise.all([
    getHumanChallengeApi(apiUrl, cleanId, milestoneIndex),
    buildApproveTx(apiUrl, { escrowId: cleanId, milestoneIndex, signer: walletAddress }),
  ]);
  const challenge = parseHumanApprovalChallenge(rawChallenge.canonical, { escrowId: cleanId, milestoneIndex, expectedSkillHash: SKILL_HASHES[scale] });
  const summary = decodeApproveSummary(built.unsignedXdr);
  assertApproveMatches(summary, cleanId, walletAddress, milestoneIndex);
  return { canonical: rawChallenge.canonical, challenge, unsignedXdr: built.unsignedXdr, summary };
}

function useApprovalActions(wallet: ApprovalWallet, apiUrl: string, escrowId: string, scale: 'rehearsal' | 'final', onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingApproval | null>(null);
  const [result, setResult] = useState<(SubmittedTx & { receiptId?: number }) | null>(null);
  const lockRef = useRef(false);
  const cleanId = escrowId.trim();
  useEffect(() => { setPending(null); }, [cleanId, wallet.address]);

  const run = async (fn: () => Promise<void>) => {
    if (lockRef.current) return;
    lockRef.current = true; setBusy(true); setError(null);
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { lockRef.current = false; setBusy(false); }
  };

  const prepare = (milestoneIndex: number) => run(async () => {
    setResult(null);
    setPending(await loadPendingApproval(apiUrl, cleanId, wallet.address, milestoneIndex, scale));
  });
  const confirm = () => run(async () => {
    if (!pending) return;
    const out = await executeApproval(wallet, apiUrl, pending);
    setResult(out); setPending(null);
    if (out.status === 'SUCCESS') onDone();
  });
  const dispute = (milestoneIndex: number) => run(async () => {
    setResult({ hash: (await openDisputeApi(apiUrl, { escrowId: cleanId, milestoneIndex })).hash, status: 'SUCCESS' }); onDone();
  });
  return { busy, error, pending, result, prepare, confirm, dispute, cancel: () => setPending(null) };
}

export function ApproveAndDisputeCard({ wallet, apiUrl, escrowId, scale, onDone }: {
  wallet: ApprovalWallet; apiUrl: string; escrowId: string; scale: 'rehearsal' | 'final'; onDone: () => void;
}) {
  const act = useApprovalActions(wallet, apiUrl, escrowId, scale, onDone);
  const disabled = act.busy || !escrowId.trim() || wallet.status !== 'ready';
  const href = act.result ? safeStellarExpertUrl('tx', act.result.hash) : null;
  const ok = act.result?.status === 'SUCCESS';
  return (
    <section className="card">
      <h3>Co-aprobación (Hito 3) y Disputa (Hito 2)</h3>
      <div className="row">
        <button type="button" onClick={() => act.prepare(2)} disabled={disabled}>Co-aprobar Hito 3 (Cavos 1/2)</button>
        <button type="button" className="danger" onClick={() => act.dispute(1)} disabled={disabled}>Disputar Hito 2</button>
      </div>
      {act.pending && <ApproveReview pending={act.pending} busy={act.busy} ready={wallet.status === 'ready'} onConfirm={act.confirm} onCancel={act.cancel} />}
      {act.error && <p className="error" role="alert">{act.error}</p>}
      {act.result && (
        <p className={ok ? 'ok' : 'error'} role={ok ? undefined : 'alert'}>
          Estado: {act.result.status} · {href ? <a className="mono" href={href} target="_blank" rel="noreferrer">{act.result.hash}</a> : <span className="mono">{act.result.hash}</span>}
        </p>
      )}
    </section>
  );
}
