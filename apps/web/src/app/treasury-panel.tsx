'use client';
// Bloque B2: login con Cavos, create() de la cuenta G (0 XLM, patrocinada) y trustline USDC.
import { useCavos } from '@cavos/kit/react';
import { useCallback, useEffect, useState } from 'react';
import { fundConfigFromBuild, type FundWebConfig, type WebConfig } from '../lib/config.ts';
import { fetchAccountSummary, stellarExpertUrl, type AccountSummary } from '../lib/horizon.ts';
import { ApproveAndDisputeCard } from './approve-milestone-card.tsx';
import { FundEscrowCard } from './fund-escrow-card.tsx';
import { SignMessageCard } from './sign-message-card.tsx';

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
  const refresh = useCallback(async () => {
    setSummary(await fetchAccountSummary({ fetch: window.fetch.bind(window), horizonUrl: config.horizonUrl }, address, config.usdc));
  }, [config, address]);
  return { summary, refresh };
}

function WalletActions({ wallet, config, onDone }: { wallet: StellarWallet; config: WebConfig; onDone: () => Promise<void> }) {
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
      {busy && <p>{busy}…</p>}
      {txHash && <p className="ok">Trustline confirmada: <TxLink hash={txHash} /></p>}
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}

function WalletHeader({ wallet, label }: { wallet: StellarWallet; label: string }) {
  return (
    <>
      <h2>1. Tesorería (Wallet por Cavos)</h2>
      <dl>
        <dt>Usuario</dt><dd>{label}</dd>
        <dt>Cuenta Cavos</dt>
        <dd><a className="mono" href={stellarExpertUrl('account', wallet.address)} target="_blank" rel="noreferrer">{wallet.address}</a></dd>
        <dt>Estado</dt><dd>{wallet.status}</dd>
      </dl>
    </>
  );
}

function StellarWalletCard({ wallet, config, fundConfig, onEscrowChange }: {
  wallet: StellarWallet; config: WebConfig; fundConfig: FundWebConfig; onEscrowChange: () => void;
}) {
  const { user, logout } = useCavos();
  const { summary, refresh } = useAccountSummary(config, wallet.address);
  const [, setTick] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const onDone = useCallback(async () => { setTick((t) => t + 1); await refresh(); onEscrowChange(); }, [refresh, onEscrowChange]);
  useEffect(() => { refresh().catch((e: unknown) => setLoadError(`Consultar Horizon: ${errorText(e)}`)); }, [refresh]);
  return (
    <div className="stack">
      <section className="card">
        <WalletHeader wallet={wallet} label={user?.email ?? user?.userId ?? '—'} />
        {wallet.status === 'needs-device-approval'
          ? <p className="error" role="alert">Este dispositivo aún no está aprobado para operar la wallet. Apruébalo desde Cavos antes de seguir.</p>
          : <WalletActions wallet={wallet} config={config} onDone={onDone} />}
        {loadError && <p className="error" role="alert">{loadError}</p>}
        {summary && <SummaryView summary={summary} />}
        <div className="row"><button onClick={logout}>Salir</button></div>
      </section>
      <SignMessageCard wallet={wallet} apiUrl={fundConfig.apiUrl} escrowId={fundConfig.escrowContractId} scale={fundConfig.defaultAmount === '10.0000000' ? 'final' : 'rehearsal'} onDone={onEscrowChange} />
      <FundEscrowCard wallet={wallet} webConfig={config} fundConfig={fundConfig} />
      <ApproveAndDisputeCard wallet={wallet} apiUrl={fundConfig.apiUrl} escrowId={fundConfig.escrowContractId} onDone={onEscrowChange} />
    </div>
  );
}

export function TreasuryPanel({ config, fundConfig, onEscrowChange }: {
  config: WebConfig; fundConfig?: FundWebConfig; onEscrowChange?: () => void;
}) {
  const { isAuthenticated, wallet } = useCavos();
  if (!isAuthenticated || wallet === null) return <LoginCard />;
  if (wallet.chain !== 'stellar') return <p className="error" role="alert">Wallet Stellar no conectada (cadena {wallet.chain}).</p>;
  return <StellarWalletCard wallet={wallet} config={config} fundConfig={fundConfig ?? fundConfigFromBuild()} onEscrowChange={onEscrowChange ?? (() => undefined)} />;
}
