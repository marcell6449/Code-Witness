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

const INITIAL_CONFIG = loadConfig();
const INITIAL_FUND_CONFIG = fundConfigFromBuild();

export default function Home() {
  if (INITIAL_CONFIG instanceof WebConfigError) {
    return (
      <main>
        <header className="bar"><h1>Code Witness</h1><span className="badge">Stellar testnet</span></header>
        <p className="error" role="alert">Configuración incompleta. {INITIAL_CONFIG.message}</p>
      </main>
    );
  }
  return (
    <main>
      <Providers config={INITIAL_CONFIG}>
        <Dashboard webConfig={INITIAL_CONFIG} fundConfig={INITIAL_FUND_CONFIG} />
      </Providers>
    </main>
  );
}
