// Deploy de un escrow multi-release: build en Trustless Work, revisión del XDR, firma de ADMIN y envío.
// Fail-closed: un resultado incierto o un contrato distinto al construido detiene el script sin reintentar.
import type { DeployRequest, TwOps } from '@code-witness/tw';
import type { Keypair } from '@stellar/stellar-sdk';
import type { Logger } from './log.ts';
import { signChecked } from './sign-guard.ts';

export const EXPLORER = 'https://stellar.expert/explorer/testnet';

export class DeployError extends Error {
  constructor(readonly code: 'TX_NOT_CONFIRMED' | 'CONTRACT_MISMATCH', detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'DeployError';
  }
}

/** Recibe cada unsignedXdr antes de firmarlo (para guardarlo como fixture). */
export type RecordXdr = (step: string, unsignedXdr: string) => void;

export async function deployEscrow(
  ops: Pick<TwOps, 'buildDeploy' | 'submitDeploy'>, request: DeployRequest, admin: Keypair, log: Logger, record: RecordXdr = () => undefined,
): Promise<{ contractId: string; hash: string }> {
  const built = await ops.buildDeploy(request);
  record('deploy', built.unsignedXdr);
  const outcome = await ops.submitDeploy(signChecked(built.unsignedXdr, admin, null));
  const contractId = outcome.contractId ?? built.contractId;
  log(outcome.status === 'SUCCESS' ? 'info' : 'error', 'STEP', {
    step: 'deploy', status: outcome.status, contract: `${EXPLORER}/contract/${contractId}`, tx: `${EXPLORER}/tx/${outcome.hash}`,
  });
  if (outcome.status !== 'SUCCESS') throw new DeployError('TX_NOT_CONFIRMED', `deploy: ${outcome.status}; consultar ${outcome.hash}`);
  if (contractId !== built.contractId) throw new DeployError('CONTRACT_MISMATCH', `se construyó ${built.contractId} y se confirmó ${contractId}`);
  return { contractId, hash: outcome.hash };
}
