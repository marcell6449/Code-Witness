'use client';
// Único lugar con Cavos (CLAUDE.md §4 y §6). appSalt fijo: cambiarlo cambia las cuentas de los usuarios.
import { CavosProvider } from '@cavos/kit/react';
import type { ReactNode } from 'react';
import type { WebConfig } from '../lib/config.ts';

const APP_SALT = 'codewitness';

export function Providers({ config, children }: { config: WebConfig; children: ReactNode }) {
  return (
    <CavosProvider
      config={{
        appId: config.cavosAppId,
        environment: config.cavosEnvironment,
        network: 'testnet',
        chains: ['stellar'],
        defaultChain: 'stellar',
        appSalt: APP_SALT,
      }}
      modal={{ appName: 'Code Witness', theme: 'light', providers: ['google', 'email'] }}
    >
      {children}
    </CavosProvider>
  );
}
