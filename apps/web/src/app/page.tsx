'use client';
import { WebConfigError, webConfigFromBuild, type WebConfig } from '../lib/config.ts';
import { Providers } from './providers.tsx';
import { TreasuryPanel } from './treasury-panel.tsx';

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
  return (
    <main>
      <header className="bar">
        <strong>Code Witness</strong>
        <span>Red: Stellar testnet</span>
        <a href="https://docs.cavos.xyz/docs/stellar" target="_blank" rel="noreferrer">Wallet por Cavos</a>
      </header>
      {config instanceof WebConfigError
        ? <p className="error" role="alert">Configuración incompleta. {config.message}</p>
        : <Providers config={config}><TreasuryPanel config={config} /></Providers>}
    </main>
  );
}
