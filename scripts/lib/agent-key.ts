// §5: AGENT_SECRET_KEY fue temporal en scripts/.env solo para el ensayo del 2 dic (evidencia en
// packages/core/test/fixtures/rehearsal/run.json). Desde el 3 dic la llave del agente vive solo en apps/api,
// así que scripts no puede firmar como agente: el ensayo falla cerrado antes de tocar la red.
import type { Keypair } from '@stellar/stellar-sdk';

export type AgentKeyErrorCode = 'AGENT_SECRET_FORBIDDEN' | 'AGENT_SIGNER_RETIRED';
export class AgentKeyError extends Error {
  constructor(readonly code: AgentKeyErrorCode, message: string) { super(message); }
}

const RETIRED_VARIABLE = 'AGENT_SECRET_KEY';

/** Firmante del agente para rehearsal.ts. Nunca lee la llave: si aparece la rechaza; si no, no hay firmante. */
export function rehearsalAgentSigner(env: Readonly<Record<string, string | undefined>>): Keypair {
  if (env[RETIRED_VARIABLE]) {
    throw new AgentKeyError('AGENT_SECRET_FORBIDDEN', `${RETIRED_VARIABLE} no puede estar en scripts/.env desde el 3 dic (§5): bórrala; la llave del agente vive solo en apps/api`);
  }
  throw new AgentKeyError('AGENT_SIGNER_RETIRED', 'el ensayo ya está probado (run.json); scripts no tiene la llave del agente (§5), así que no puede repetir los pasos que firma el agente');
}
