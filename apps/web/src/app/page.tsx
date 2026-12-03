'use client';
import { fundConfigFromBuild, WebConfigError, webConfigFromBuild, type WebConfig } from '../lib/config.ts';
import { Dashboard } from './dashboard.tsx';
import { Providers } from './providers.tsx';

function loadConfig(): WebConfig | WebConfigError {
  try {
    return webConfigFromBuild();
  } catch (error) {
    if (error instanceof WebConfigError) return error;
    throw error;
  }
}

export default function Home() {
  const config = loadConfig();
  const fundConfig = fundConfigFromBuild();
  const contractUrl = fundConfig.escrowContractId
    ? `https://stellar.expert/explorer/testnet/contract/${fundConfig.escrowContractId}`
    : null;
  return (
    <main>
      <header className="bar">
        <strong>Code Witness</strong>
        <span className="badge">Stellar testnet</span>
        <a href="https://docs.cavos.xyz/docs/stellar" target="_blank" rel="noreferrer">Wallet por Cavos</a>
        <a href="https://docs.trustlesswork.com" target="_blank" rel="noreferrer">Escrow por Trustless Work</a>
        {contractUrl && <a className="mono" href={contractUrl} target="_blank" rel="noreferrer">Contrato: {fundConfig.escrowContractId}</a>}
      </header>
      {config instanceof WebConfigError
        ? <p className="error" role="alert">Configuración incompleta. {config.message}</p>
        : <Providers config={config}><Dashboard webConfig={config} fundConfig={fundConfig} /></Providers>}
    </main>
  );
}
