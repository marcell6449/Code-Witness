'use client';
// Bloques B2 y B4: login con Cavos, create() de la cuenta G (0 XLM, patrocinada), trustline USDC y signMessage.
import { useCavos } from '@cavos/kit/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { WebConfigError, type WebConfig } from '../lib/config.ts';
import { escrowConfigFromBuild, type EscrowConfig } from '../lib/escrow-config.ts';
import { EscrowActions } from './escrow-actions.tsx';
import { SignMessageCard } from './sign-message-card.tsx';
import { fetchAccountSummary, stellarExpertUrl, type AccountSummary } from '../lib/horizon.ts';

type AnyWallet = NonNullable<ReturnType<typeof useCavos>['wallet']>;
type StellarWallet = Extract<AnyWallet, { chain: 'stellar' }>;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function useAction() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (label: string, action: () => Promise<void>) => {
    setBusy(label);
    setError(null);
    try { await action(); } catch (e) { setError(`${label}: ${errorText(e)}`); } finally { setBusy(null); }
  }, []);
  return { busy, error, run };
}

function LoginCard() {
  const { login, openModal, isLoading, authError, clearAuthError } = useCavos();
  const { busy, error, run } = useAction();
  const google = () => run('Login con Google', async () => { clearAuthError(); await login('google'); });
  return (
    <section className="card">
      <h2>Tesorería</h2>
      <div className="row">
        <button onClick={google} disabled={isLoading || busy !== null}>Entrar con Google</button>
        <button onClick={openModal} disabled={isLoading}>Otras opciones (correo)</button>
      </div>
      {isLoading && <p>Conectando con Cavos…</p>}
      {(authError ?? error) && <p className="error" role="alert">{authError ?? error}</p>}
    </section>
  );
}

function TxLink({ hash }: { hash: string }) {
  return <a className="mono" href={stellarExpertUrl('tx', hash)} target="_blank" rel="noreferrer">{hash}</a>;
}

function SummaryView({ summary }: { summary: AccountSummary }) {
  if (!summary.exists) return <p>La cuenta aún no existe en la red (falta crearla).</p>;
  return (
    <dl>
      <dt>XLM</dt><dd>{summary.xlm}</dd>
      <dt>USDC</dt><dd>{summary.usdc ?? 'sin trustline'}</dd>
      <dt>Reservas patrocinadas</dt><dd>{summary.numSponsored}</dd>
      <dt>Thresholds</dt><dd>bajo {summary.thresholds.low} · medio {summary.thresholds.med} · alto {summary.thresholds.high}</dd>
      <dt>Signers</dt>
      <dd>{summary.signers.map((s) => <div key={s.key} className="mono">{s.key} (peso {s.weight})</div>)}</dd>
    </dl>
  );
}

function useAccountSummary(config: WebConfig, address: string) {
  const [summary, setSummary] = useState<AccountSummary | null>(null);
  const refresh = useCallback(async (): Promise<AccountSummary> => {
    const fresh = await fetchAccountSummary({ fetch: window.fetch.bind(window), horizonUrl: config.horizonUrl }, address, config.usdc);
    setSummary(fresh);
    return fresh;
  }, [config, address]);
  return { summary, refresh };
}

function WalletActions({ wallet, config, loadSummary, onDone }: {
  wallet: StellarWallet; config: WebConfig; loadSummary: () => Promise<AccountSummary>; onDone: () => Promise<void>;
}) {
  const { busy, error, run } = useAction();
  const [txHash, setTxHash] = useState<string | null>(null);
  const create = () => run('Crear cuenta', async () => { await wallet.create(); await onDone(); });
  const trustline = () => run('Trustline USDC', async () => { setTxHash(await wallet.addTrustline(config.usdc)); await onDone(); });
  const refresh = () => run('Consultar Horizon', onDone);
  return (
    <>
      <div className="row">
        <button onClick={create} disabled={busy !== null || wallet.status !== 'undeployed'}>1. Crear cuenta (0 XLM)</button>
        <button onClick={trustline} disabled={busy !== null || wallet.status !== 'ready'}>2. Trustline USDC</button>
        <button onClick={refresh} disabled={busy !== null}>Actualizar desde Horizon</button>
      </div>
      <SignMessageCard wallet={wallet} loadSummary={loadSummary} run={run} busy={busy !== null} />
      {busy && <p>{busy}…</p>}
      {txHash && <p className="ok">Trustline confirmada: <TxLink hash={txHash} /></p>}
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}

function loadEscrowConfig(): EscrowConfig | WebConfigError {
  try {
    return escrowConfigFromBuild();
  } catch (error) {
    if (error instanceof WebConfigError) return error;
    throw error;
  }
}

function EscrowSection({ wallet, config }: { wallet: StellarWallet; config: WebConfig }) {
  const escrow = useMemo(loadEscrowConfig, []);
  if (escrow instanceof WebConfigError) return <p className="error" role="alert">Escrow sin configurar. {escrow.message}</p>;
  return <EscrowActions wallet={wallet} web={config} cfg={escrow} />;
}

function StellarWalletCard({ wallet, config }: { wallet: StellarWallet; config: WebConfig }) {
  const { user, logout } = useCavos();
  const { summary, refresh } = useAccountSummary(config, wallet.address);
  const [, setTick] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const onDone = useCallback(async () => { setTick((t) => t + 1); await refresh(); }, [refresh]);
  useEffect(() => { refresh().catch((e: unknown) => setLoadError(`Consultar Horizon: ${errorText(e)}`)); }, [refresh]);
  return (
    <section className="card">
      <h2>Tesorería</h2>
      <dl>
        <dt>Usuario</dt><dd>{user?.email ?? user?.userId ?? '—'}</dd>
        <dt>Cuenta Cavos</dt>
        <dd><a className="mono" href={stellarExpertUrl('account', wallet.address)} target="_blank" rel="noreferrer">{wallet.address}</a></dd>
        <dt>Estado</dt><dd>{wallet.status}</dd>
      </dl>
      {wallet.status === 'needs-device-approval'
        ? <p className="error" role="alert">Este dispositivo aún no está aprobado para operar la wallet. Apruébalo desde Cavos antes de seguir.</p>
        : <><WalletActions wallet={wallet} config={config} loadSummary={refresh} onDone={onDone} /><EscrowSection wallet={wallet} config={config} /></>}
      {loadError && <p className="error" role="alert">{loadError}</p>}
      {summary && <SummaryView summary={summary} />}
      <div className="row"><button onClick={logout}>Salir</button></div>
    </section>
  );
}

export function TreasuryPanel({ config }: { config: WebConfig }) {
  const { isAuthenticated, wallet } = useCavos();
  if (!isAuthenticated || wallet === null) return <LoginCard />;
  if (wallet.chain !== 'stellar') return <p className="error" role="alert">Wallet Stellar no conectada (cadena {wallet.chain}).</p>;
  return <StellarWalletCard wallet={wallet} config={config} />;
}
