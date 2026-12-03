'use client';
// Bloque B4: firma real de signMessage con Cavos para el fixture del test cavos-signature de A.
import { useState } from 'react';
import type { AccountSummary } from '../lib/horizon.ts';
import { FIXTURE_MESSAGE, buildSignFixture, horizonSnapshot, type SignMessageFixture } from '../lib/sign-fixture.ts';
import type { MessageSignature } from '@cavos/kit';

const FIXTURE_FILE = 'cavos-sign-message.json';
const JSON_INDENT = 2;

interface Signable { address: string; signMessage(message: string): Promise<MessageSignature>; }

function download(fixture: SignMessageFixture): void {
  const blob = new Blob([`${JSON.stringify(fixture, null, JSON_INDENT)}\n`], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = FIXTURE_FILE;
  link.click();
  URL.revokeObjectURL(url);
}

/** Relee Horizon al firmar: el fixture lleva los signers vigentes, no los que había en pantalla. */
export function SignMessageCard({ wallet, loadSummary, run, busy }: {
  wallet: Signable; loadSummary: () => Promise<AccountSummary>; busy: boolean;
  run: (label: string, action: () => Promise<void>) => Promise<void>;
}) {
  const [fixture, setFixture] = useState<SignMessageFixture | null>(null);
  const sign = () => run('Firmar mensaje', async () => {
    setFixture(null);
    const signature = await wallet.signMessage(FIXTURE_MESSAGE);
    const horizon = horizonSnapshot(await loadSummary());
    setFixture(buildSignFixture({ message: FIXTURE_MESSAGE, account: wallet.address, signature, horizon, now: new Date() }));
  });
  return (
    <>
      <p>Mensaje: <span className="mono">{FIXTURE_MESSAGE}</span></p>
      <div className="row">
        <button onClick={sign} disabled={busy}>3. Firmar mensaje (signMessage)</button>
        {fixture && <button onClick={() => download(fixture)}>Descargar {FIXTURE_FILE}</button>}
      </div>
      {fixture && <p className="ok">Firma verificada localmente con {fixture.publicKey}, signer con peso {'>'} 0 en Horizon.</p>}
      {fixture && <pre className="mono">{JSON.stringify(fixture, null, JSON_INDENT)}</pre>}
    </>
  );
}
