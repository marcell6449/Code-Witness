'use client';
// Tarjeta B04: firma de mensaje off-chain con Cavos para entregar fixture real a A.
import { useState } from 'react';
import { DEFAULT_TEST_MESSAGE, formatMessageFixture, type MessageFixture } from '../lib/cavos-signing.ts';

export interface SignMessageWallet {
  status: string;
  signMessage: (message: string) => Promise<{ signature: Uint8Array; publicKey: string; curve?: string }>;
}

function FixtureResult({ fixture }: { fixture: MessageFixture }) {
  const json = JSON.stringify(fixture, null, 2);
  return (
    <div className="stack">
      <p className="ok">Firma generada con clave de control: <span className="mono">{fixture.publicKey}</span></p>
      <pre className="mono" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{json}</pre>
      <button type="button" onClick={() => navigator.clipboard.writeText(json)}>Copiar fixture JSON</button>
    </div>
  );
}

export function SignMessageCard({ wallet }: { wallet: SignMessageWallet }) {
  const [message, setMessage] = useState(DEFAULT_TEST_MESSAGE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fixture, setFixture] = useState<MessageFixture | null>(null);

  const onSign = async () => {
    setBusy(true);
    setError(null);
    try {
      setFixture(formatMessageFixture(message, await wallet.signMessage(message)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card">
      <h3>Firma de mensaje (B04 / signMessage)</h3>
      <div className="row">
        <input value={message} onChange={(e) => setMessage(e.target.value)} aria-label="Mensaje a firmar" />
        <button type="button" onClick={onSign} disabled={busy || wallet.status === 'needs-device-approval'}>
          {busy ? 'Firmando…' : 'Firmar mensaje'}
        </button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {fixture && <FixtureResult fixture={fixture} />}
    </section>
  );
}
