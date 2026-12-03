'use client';
import { WebConfigError, webConfigFromBuild, type WebConfig } from '../lib/config.ts';
import { Providers } from './providers.tsx';
import { ToolsBar } from './tools-bar.tsx';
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
      {/* Next.js solo incrusta NEXT_PUBLIC_* leídas con el nombre literal. */}
      <ToolsBar contractId={process.env.NEXT_PUBLIC_ESCROW_CONTRACT_ID} />
      {config instanceof WebConfigError
        ? <p className="error" role="alert">Configuración incompleta. {config.message}</p>
        : <Providers config={config}><TreasuryPanel config={config} /></Providers>}
    </main>
  );
}
