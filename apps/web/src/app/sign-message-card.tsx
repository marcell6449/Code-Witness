'use client';
// Tarjeta B04 + Escena 2: registro firmado de política SKILL.md (POST /api/escrows/register-skill) y fixture signMessage.
import { useState } from 'react';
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
  const json = JSON.stringify(fixture, null, 2);
  return (
    <div className="stack">
      <p className="ok">Clave de control: <span className="mono">{fixture.publicKey}</span></p>
      <pre className="mono" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{json}</pre>
      <button type="button" onClick={() => navigator.clipboard.writeText(json)}>Copiar fixture JSON</button>
    </div>
  );
}

function useSignActions(wallet: SignMessageWallet, apiUrl: string, escrowId: string, scale: 'rehearsal' | 'final', onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [fixture, setFixture] = useState<MessageFixture | null>(null);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError(null); setOk(null);
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };

  const registerPolicy = () => run(async () => {
    const hash = SKILL_HASHES[scale];
    const signedPayload = buildSkillPolicyCanonical(escrowId.trim(), hash, new Date().toISOString());
    const signed = formatMessageFixture(signedPayload, await wallet.signMessage(signedPayload));
    await registerSkillApi(apiUrl, { escrowId: escrowId.trim(), treasuryAccount: wallet.address, controlPubkey: signed.publicKey, signedPayload, signature: signed.signatureBase64 });
    setOk(`Política SKILL.md registrada (${hash.slice(0, 12)}…)`);
    onDone();
  });

  const signCustom = (message: string) => run(async () => {
    setFixture(formatMessageFixture(message, await wallet.signMessage(message)));
  });

  return { busy, error, ok, fixture, registerPolicy, signCustom };
}

export function SignMessageCard({ wallet, apiUrl, escrowId, scale, onDone }: {
  wallet: SignMessageWallet; apiUrl: string; escrowId: string; scale: 'rehearsal' | 'final'; onDone: () => void;
}) {
  const [message, setMessage] = useState(DEFAULT_TEST_MESSAGE);
  const act = useSignActions(wallet, apiUrl, escrowId, scale, onDone);
  const blocked = act.busy || wallet.status === 'needs-device-approval';
  return (
    <section className="card">
      <h3>Política SKILL.md y firma (Cavos signMessage)</h3>
      <div className="row">
        <button type="button" className="primary" onClick={act.registerPolicy} disabled={blocked || !escrowId.trim()}>
          Firmar y registrar SKILL.md ({scale})
        </button>
      </div>
      <div className="row">
        <input value={message} onChange={(e) => setMessage(e.target.value)} aria-label="Mensaje a firmar" />
        <button type="button" onClick={() => act.signCustom(message)} disabled={blocked}>Firmar fixture B04</button>
      </div>
      {act.ok && <p className="ok">{act.ok}</p>}
      {act.error && <p className="error" role="alert">{act.error}</p>}
      {act.fixture && <FixtureResult fixture={act.fixture} />}
    </section>
  );
}
