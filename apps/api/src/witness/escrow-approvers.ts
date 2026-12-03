// roles.approvers leído on-chain con el GET de Trustless Work (CLAUDE.md §5). Fail-closed ante error o forma inesperada.
import type { Tw } from '@code-witness/contracts';
import { ApiError } from '../errors.ts';

export function createApproversLoader(tw: Pick<Tw, 'getEscrow'>): (escrowId: string) => Promise<string[]> {
  return async (escrowId) => {
    let approvers: string | string[] | undefined;
    try {
      approvers = (await tw.getEscrow(escrowId)).roles['approvers'];
    } catch (error) {
      throw new ApiError('UPSTREAM_UNAVAILABLE', `Trustless Work no devolvió el escrow: ${error instanceof Error ? error.message : 'desconocido'}`);
    }
    if (!Array.isArray(approvers)) throw new ApiError('UPSTREAM_INVALID', 'roles.approvers no es una lista');
    return approvers;
  };
}
