'use client';
// Co-aprobación humana con Cavos (hito 3, 2/2) con xdr-guard V1-V6 fail-closed, reto canónico y disputa.
import { useEffect, useRef, useState } from 'react';
import { buildApproveTx, getHumanChallengeApi, openDisputeApi, submitHumanApprovalApi, type SubmittedTx } from '../lib/api-client.ts';
import { formatMessageFixture, parseHumanApprovalChallenge, SKILL_HASHES, type HumanChallengeView } from '../lib/cavos-signing.ts';
import type { FundWebConfig, WebConfig } from '../lib/config.ts';
import { safeNetAfterTwFee, scaleMilestoneAmount } from '../lib/demo-presets.ts';
import {
  buildApproveExpectedFromConfig, decodeApproveSummary, validateBeforeSign, verifySignedPreservesBody,
  type ApproveSummary, type GuardOutcome,
} from '../lib/fund-xdr.ts';
import { safeStellarExpertUrl } from '../lib/horizon.ts';

export interface ApprovalWallet {
  address: string;
  controlAddress?: string;
  status: string;
  signMessage: (message: string) => Promise<{ signature: Uint8Array; publicKey: string; curve?: string }>;
  signXdr: (xdr: string) => Promise<string>;
}

interface PendingApproval { canonical: string; challenge: HumanChallengeView; unsignedXdr: string; summary: ApproveSummary; guard: GuardOutcome }

function ApproveReview({ pending, busy, ready, onConfirm, onCancel }: {
  pending: PendingApproval; busy: boolean; ready: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  const rejectedDetail = pending.guard.status === 'rejected' && !pending.guard.check.ok ? pending.guard.check.detail : null;
  return (
    <div className="card">
      <p><strong>Confirmación V9 — Aprobar hito {pending.challenge.milestoneIndex + 1} ({pending.guard.label})</strong></p>
      {rejectedDetail && <p className="error" role="alert">Bloqueado ({pending.guard.label}): {rejectedDetail}</p>}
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
        <button type="button" className="primary" onClick={onConfirm} disabled={busy || !ready || pending.guard.status !== 'validated'}>Firmar recibo + aprobar</button>
        <button type="button" onClick={onCancel} disabled={busy}>Cancelar</button>
      </div>
    </div>
  );
}

async function executeApproval(wallet: ApprovalWallet, apiUrl: string, pending: PendingApproval) {
  const msgSig = formatMessageFixture(pending.canonical, await wallet.signMessage(pending.canonical));
  if (wallet.controlAddress && msgSig.publicKey !== wallet.controlAddress) {
    throw new Error('la clave pública de signMessage no coincide con controlAddress');
  }
  const signedXdr = await wallet.signXdr(pending.unsignedXdr);
  verifySignedPreservesBody(pending.unsignedXdr, signedXdr, msgSig.publicKey);
  return submitHumanApprovalApi(apiUrl, { canonical: pending.canonical, signature: msgSig.signatureBase64, controlPubkey: msgSig.publicKey, signedXdr });
}

async function loadPendingApproval(webConfig: WebConfig, fundConfig: FundWebConfig, wallet: ApprovalWallet, cleanId: string, milestoneIndex: number): Promise<PendingApproval> {
  const [rawChallenge, built] = await Promise.all([
    getHumanChallengeApi(fundConfig.apiUrl, cleanId, milestoneIndex),
    buildApproveTx(fundConfig.apiUrl, { escrowId: cleanId, milestoneIndex, signer: wallet.address }),
  ]);
  const challenge = parseHumanApprovalChallenge(rawChallenge.canonical, {
    escrowId: cleanId, milestoneIndex, expectedSkillHash: SKILL_HASHES[fundConfig.scale],
    expectedReceiver: fundConfig.roles.supplier || undefined, expectedAmount: scaleMilestoneAmount(fundConfig.scale, milestoneIndex),
  });
  const summary = decodeApproveSummary(built.unsignedXdr);
  const expected = buildApproveExpectedFromConfig(webConfig, fundConfig, cleanId, milestoneIndex, wallet.address, wallet.controlAddress ?? '');
  const guard = await validateBeforeSign(built.unsignedXdr, expected, { horizonUrl: webConfig.horizonUrl });
  return { canonical: rawChallenge.canonical, challenge, unsignedXdr: built.unsignedXdr, summary, guard };
}

function useApprovalActions(wallet: ApprovalWallet, webConfig: WebConfig, fundConfig: FundWebConfig, onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingApproval | null>(null);
  const [result, setResult] = useState<(SubmittedTx & { receiptId?: number }) | null>(null);
  const lockRef = useRef(false);
  const cleanId = fundConfig.escrowContractId.trim();
  useEffect(() => { setPending(null); }, [cleanId, wallet.address]);

  const run = async (fn: () => Promise<void>) => {
    if (lockRef.current) return;
    lockRef.current = true; setBusy(true); setError(null);
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { lockRef.current = false; setBusy(false); }
  };

  const prepare = (milestoneIndex: number) => run(async () => {
    setResult(null);
    setPending(await loadPendingApproval(webConfig, fundConfig, wallet, cleanId, milestoneIndex));
  });
  const confirm = () => run(async () => {
    if (!pending || pending.guard.status !== 'validated') return;
    const out = await executeApproval(wallet, fundConfig.apiUrl, pending);
    setResult(out); setPending(null);
    if (out.status === 'SUCCESS') onDone();
  });
  const dispute = (milestoneIndex: number) => run(async () => {
    setResult({ hash: (await openDisputeApi(fundConfig.apiUrl, { escrowId: cleanId, milestoneIndex })).hash, status: 'SUCCESS' }); onDone();
  });
  return { busy, error, pending, result, prepare, confirm, dispute, cancel: () => setPending(null) };
}

export function ApproveAndDisputeCard({ wallet, webConfig, fundConfig, onDone }: {
  wallet: ApprovalWallet; webConfig: WebConfig; fundConfig: FundWebConfig; onDone: () => void;
}) {
  const act = useApprovalActions(wallet, webConfig, fundConfig, onDone);
  const disabled = act.busy || !fundConfig.escrowContractId.trim() || wallet.status !== 'ready';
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
