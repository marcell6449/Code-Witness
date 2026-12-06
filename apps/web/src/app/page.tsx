'use client';
import { WebConfigError, webConfigFromBuild, type WebConfig } from '../lib/config.ts';
import { escrowConfigFromBuild, type EscrowConfig } from '../lib/escrow-config.ts';
import { Console } from './console.tsx';
import { Providers } from './providers.tsx';
import { ToolsBar } from './tools-bar.tsx';

function loadConfig(): { web: WebConfig; cfg: EscrowConfig } | WebConfigError {
  try {
    return { web: webConfigFromBuild(), cfg: escrowConfigFromBuild() };
  } catch (error) {
    if (error instanceof WebConfigError) return error;
    throw error;
  }
}

export default function Home() {
  const config = loadConfig();
  return (
    <main className="app">
      {/* Next.js solo incrusta NEXT_PUBLIC_* leídas con el nombre literal. */}
      <ToolsBar contractId={process.env.NEXT_PUBLIC_ESCROW_CONTRACT_ID} />
      {config instanceof WebConfigError
        ? <p className="error" role="alert">Configuración incompleta. {config.message}</p>
        : <Providers config={config.web}><Console web={config.web} cfg={config.cfg} /></Providers>}
    </main>
  );
}
