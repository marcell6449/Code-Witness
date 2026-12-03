'use client';
// Columna 1: Tesorería con Cavos (login, create, trustline USDC, Horizon, onStatusChange y bloqueo en needs-device-approval).
import { useCavos } from '@cavos/kit/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { fundConfigFromBuild, type FundWebConfig, type WebConfig } from '../lib/config.ts';
import { fetchAccountSummary, safeStellarExpertUrl, type AccountSummary } from '../lib/horizon.ts';
import { ApproveAndDisputeCard } from './approve-milestone-card.tsx';
import { FundEscrowCard } from './fund-escrow-card.tsx';
import { SignMessageCard } from './sign-message-card.tsx';

type AnyWallet = NonNullable<ReturnType<typeof useCavos>['wallet']>;
type StellarWallet = Extract<AnyWallet, { chain: 'stellar' }>;

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function useAction() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lockRef = useRef(false);
  const run = useCallback(async (label: string, action: () => Promise<void>) => {
    if (lockRef.current) return;
    lockRef.current = true; setBusy(label); setError(null);
    try { await action(); } catch (e) { setError(`${label}: ${errorText(e)}`); } finally { lockRef.current = false; setBusy(null); }
  }, []);
  return { busy, error, run };
}

function LoginCard() {
  const { login, openModal, isLoading, authError, clearAuthError } = useCavos();
  const { busy, error, run } = useAction();
  const google = () => run('Login con Google', async () => { clearAuthError(); await login('google'); });
  return (
    <section className="card">
      <h2>1. Tesorería (Wallet por Cavos)</h2>
      <div className="row">
        <button type="button" className="primary" onClick={google} disabled={isLoading || busy !== null}>Entrar con Google</button>
        <button type="button" onClick={openModal} disabled={isLoading || busy !== null}>Otras opciones (correo)</button>
      </div>
      {isLoading && <p>Conectando con Cavos…</p>}
      {(authError ?? error) && <p className="error" role="alert">{authError ?? error}</p>}
    </section>
  );
}

function TxLink({ hash }: { hash: string }) {
  const href = safeStellarExpertUrl('tx', hash);
  return href ? <a className="mono" href={href} target="_blank" rel="noreferrer">{hash}</a> : <span className="mono">{hash}</span>;
}

function SummaryView({ summary }: { summary: AccountSummary }) {
  if (!summary.exists) return <p>La cuenta aún no existe en la red (falta crearla).</p>;
  return (
    <div>
      <dl>
        <dt>XLM / USDC</dt><dd>{summary.xlm} XLM · {summary.usdc ?? 'sin trustline'} USDC</dd>
        <dt>Patrocinadas</dt><dd>{summary.numSponsored}</dd>
      </dl>
      <details>
        <summary>Signers ({summary.signers.length}) y thresholds ({summary.thresholds.low}/{summary.thresholds.med}/{summary.thresholds.high})</summary>
        {summary.signers.map((s) => <div key={s.key} className="mono">{s.key} (peso {s.weight})</div>)}
      </details>
    </div>
  );
}

function useAccountSummary(config: WebConfig, address: string) {
  const [summary, setSummary] = useState<AccountSummary | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    setLoadError(null);
    try {
      setSummary(await fetchAccountSummary({ fetch: window.fetch.bind(window), horizonUrl: config.horizonUrl }, address, config.usdc));
    } catch (e) { setLoadError(`Consultar Horizon: ${errorText(e)}`); }
  }, [config, address]);
  return { summary, loadError, refresh };
}

function WalletActions({ wallet, config, onDone }: { wallet: StellarWallet; config: WebConfig; onDone: () => Promise<void> }) {
  const { busy, error, run } = useAction();
  const [txHash, setTxHash] = useState<string | null>(null);
  const create = () => run('Crear cuenta', async () => { await wallet.create(); await onDone(); });
  const trustline = () => run('Trustline USDC', async () => { setTxHash(await wallet.addTrustline(config.usdc)); await onDone(); });
  return (
    <>
      <div className="row">
        <button type="button" onClick={create} disabled={busy !== null || wallet.status !== 'undeployed'}>1. Crear cuenta (0 XLM)</button>
        <button type="button" onClick={trustline} disabled={busy !== null || wallet.status !== 'ready'}>2. Trustline USDC</button>
        <button type="button" onClick={() => run('Consultar Horizon', onDone)} disabled={busy !== null}>Actualizar Horizon</button>
      </div>
      {busy && <p>{busy}…</p>}
      {txHash && <p className="ok">Trustline confirmada: <TxLink hash={txHash} /></p>}
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}

function WalletHeader({ wallet, label }: { wallet: StellarWallet; label: string }) {
  const accountUrl = safeStellarExpertUrl('account', wallet.address);
  return (
    <>
      <h2>1. Tesorería (Wallet por Cavos)</h2>
      <dl>
        <dt>Usuario</dt><dd>{label}</dd>
        <dt>Cuenta Cavos</dt>
        <dd>{accountUrl ? <a className="mono" href={accountUrl} target="_blank" rel="noreferrer">{wallet.address}</a> : <span className="mono">{wallet.address}</span>}</dd>
        <dt>Estado</dt><dd>{wallet.status}</dd>
      </dl>
    </>
  );
}

function OperationalCards({ wallet, config, fundConfig, onDone }: {
  wallet: StellarWallet; config: WebConfig; fundConfig: FundWebConfig; onDone: () => void;
}) {
  if (wallet.status === 'needs-device-approval') return null;
  const scale = fundConfig.defaultAmount === '10.0000000' ? 'final' : 'rehearsal';
  return (
    <>
      <SignMessageCard wallet={wallet} apiUrl={fundConfig.apiUrl} escrowId={fundConfig.escrowContractId} scale={scale} onDone={onDone} />
      <FundEscrowCard wallet={wallet} webConfig={config} fundConfig={fundConfig} onDone={onDone} />
      <ApproveAndDisputeCard wallet={wallet} apiUrl={fundConfig.apiUrl} escrowId={fundConfig.escrowContractId} scale={scale} onDone={onDone} />
    </>
  );
}

function StellarWalletCard({ wallet, config, fundConfig, onEscrowChange }: {
  wallet: StellarWallet; config: WebConfig; fundConfig: FundWebConfig; onEscrowChange: () => void;
}) {
  const { user, logout } = useCavos();
  const { summary, loadError, refresh } = useAccountSummary(config, wallet.address);
  const { busy: outBusy, run: runOut } = useAction();
  const [, setTick] = useState(0);
  const onDone = useCallback(async () => { setTick((t) => t + 1); await refresh(); onEscrowChange(); }, [refresh, onEscrowChange]);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => wallet.onStatusChange(() => setTick((t) => t + 1)), [wallet]);
  return (
    <div className="stack">
      <section className="card">
        <WalletHeader wallet={wallet} label={user?.email ?? user?.userId ?? '—'} />
        {wallet.status === 'needs-device-approval'
          ? <p className="error" role="alert">Este dispositivo aún no está aprobado para operar la wallet. Apruébalo desde Cavos antes de seguir.</p>
          : <WalletActions wallet={wallet} config={config} onDone={onDone} />}
        {loadError && <p className="error" role="alert">{loadError}</p>}
        {summary && <SummaryView summary={summary} />}
        <div className="row"><button type="button" disabled={outBusy !== null} onClick={() => runOut('Salir', async () => { await logout(); })}>Salir</button></div>
      </section>
      <OperationalCards wallet={wallet} config={config} fundConfig={fundConfig} onDone={() => { void onDone(); }} />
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
