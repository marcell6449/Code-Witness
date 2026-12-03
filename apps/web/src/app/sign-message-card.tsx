'use client';
// Registro firmado de política SKILL.md con revisión previa (§8/§10) y fixture signMessage colapsable.
import { useEffect, useRef, useState } from 'react';
import { registerSkillApi } from '../lib/api-client.ts';
import {
  buildSkillPolicyCanonical, DEFAULT_TEST_MESSAGE, formatMessageFixture,
  SKILL_HASHES, type MessageFixture,
} from '../lib/cavos-signing.ts';

export interface SignMessageWallet {
  address: string;
  status: string;
  signMessage: (message: string) => Promise<{ signature: Uint8Array; publicKey: string; curve?: string }>;
}

function FixtureResult({ fixture }: { fixture: MessageFixture }) {
  const [copied, setCopied] = useState(false);
  const json = JSON.stringify(fixture, null, 2);
  const copy = () => { void navigator.clipboard.writeText(json).then(() => setCopied(true)).catch(() => setCopied(false)); };
  return (
    <div className="stack">
      <p className="ok">Clave de control: <span className="mono">{fixture.publicKey}</span></p>
      <pre className="mono" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{json}</pre>
      <button type="button" onClick={copy}>{copied ? 'Copiado' : 'Copiar fixture JSON'}</button>
    </div>
  );
}

function useSignActions(wallet: SignMessageWallet, apiUrl: string, escrowId: string, scale: 'rehearsal' | 'final', onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [pendingPayload, setPendingPayload] = useState<string | null>(null);
  const [fixture, setFixture] = useState<MessageFixture | null>(null);
  const lockRef = useRef(false);

  useEffect(() => { setPendingPayload(null); }, [escrowId, scale]);

  const run = async (fn: () => Promise<void>) => {
    if (lockRef.current) return;
    lockRef.current = true; setBusy(true); setError(null); setOk(null);
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { lockRef.current = false; setBusy(false); }
  };

  const preparePolicy = () => {
    setError(null); setOk(null);
    try { setPendingPayload(buildSkillPolicyCanonical(escrowId.trim(), SKILL_HASHES[scale], new Date().toISOString())); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };

  const confirmPolicy = () => run(async () => {
    if (!pendingPayload) return;
    const signed = formatMessageFixture(pendingPayload, await wallet.signMessage(pendingPayload));
    await registerSkillApi(apiUrl, { escrowId: escrowId.trim(), treasuryAccount: wallet.address, controlPubkey: signed.publicKey, signedPayload: pendingPayload, signature: signed.signatureBase64 });
    setPendingPayload(null); setOk(`Política SKILL.md registrada (${SKILL_HASHES[scale].slice(0, 12)}…)`); onDone();
  });

  const signCustom = (message: string) => run(async () => {
    setFixture(formatMessageFixture(message, await wallet.signMessage(message)));
  });

  return { busy, error, ok, pendingPayload, fixture, preparePolicy, confirmPolicy, cancelPolicy: () => setPendingPayload(null), signCustom };
}

function PolicyReviewBox({ payload, blocked, busy, onConfirm, onCancel }: {
  payload: string; blocked: boolean; busy: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  return (
    <div className="card">
      <p><strong>Revisar política antes de firmar (§8):</strong></p>
      <pre className="mono" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{payload}</pre>
      <div className="row">
        <button type="button" className="primary" onClick={onConfirm} disabled={blocked}>Confirmar firma Cavos</button>
        <button type="button" onClick={onCancel} disabled={busy}>Cancelar</button>
      </div>
    </div>
  );
}

export function SignMessageCard({ wallet, apiUrl, escrowId, scale, onDone }: {
  wallet: SignMessageWallet; apiUrl: string; escrowId: string; scale: 'rehearsal' | 'final'; onDone: () => void;
}) {
  const [message, setMessage] = useState(DEFAULT_TEST_MESSAGE);
  const act = useSignActions(wallet, apiUrl, escrowId, scale, onDone);
  const blocked = act.busy || wallet.status === 'needs-device-approval';
  return (
    <section className="card">
      <h3>Política SKILL.md (Cavos signMessage)</h3>
      <div className="row">
        <button type="button" className="primary" onClick={act.preparePolicy} disabled={blocked || !escrowId.trim()}>
          Revisar y registrar SKILL.md ({scale})
        </button>
      </div>
      {act.pendingPayload && <PolicyReviewBox payload={act.pendingPayload} blocked={blocked} busy={act.busy} onConfirm={act.confirmPolicy} onCancel={act.cancelPolicy} />}
      <details>
        <summary>Herramienta de firma libre (fixture Cavos)</summary>
        <div className="row">
          <input value={message} onChange={(e) => setMessage(e.target.value)} aria-label="Mensaje a firmar" />
          <button type="button" onClick={() => act.signCustom(message)} disabled={blocked}>Firmar mensaje</button>
        </div>
        {act.fixture && <FixtureResult fixture={act.fixture} />}
      </details>
      {act.ok && <p className="ok">{act.ok}</p>}
      {act.error && <p className="error" role="alert">{act.error}</p>}
    </section>
  );
}
