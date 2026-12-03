// POST /api/escrows/fund/build y /approve/build (packages/contracts, dueño B): devuelven el unsignedXdr de TW.
// apps/api no firma nada aquí; el navegador valida el XDR con xdr-guard (V1-V8) antes de firmar (CLAUDE.md §8).
import type { ApiContract } from '@code-witness/contracts';
import { TwError } from '@code-witness/tw';
import type { FastifyPluginAsync } from 'fastify';
import { ApiError } from '../errors.ts';

type FundBuild = ApiContract['POST /api/escrows/fund/build'];
type ApproveBuild = ApiContract['POST /api/escrows/approve/build'];

export interface BuildDeps {
  buildFund(contractId: string, signer: string, amount: string): Promise<{ unsignedXdr: string }>;
  buildApprove(contractId: string, approver: string, milestoneIndexes: number[]): Promise<{ unsignedXdr: string }>;
}

const CONTRACT = { type: 'string', pattern: '^C[A-Z2-7]{55}$' } as const;
const ACCOUNT = { type: 'string', pattern: '^G[A-Z2-7]{55}$' } as const;
/** Monto USDC con 1 a 7 decimales, sin signo ni exponente (formatUsdc lo vuelve a validar en packages/tw). */
const AMOUNT = { type: 'string', pattern: '^\\d{1,12}(\\.\\d{1,7})?$' } as const;
const MAX_MILESTONE_INDEX = 4;

const fundSchema = {
  body: { type: 'object', additionalProperties: false, required: ['escrowId', 'signer', 'amount'], properties: { escrowId: CONTRACT, signer: ACCOUNT, amount: AMOUNT } },
} as const;

const approveSchema = {
  body: {
    type: 'object', additionalProperties: false, required: ['escrowId', 'milestoneIndex', 'signer'],
    properties: { escrowId: CONTRACT, milestoneIndex: { type: 'integer', minimum: 0, maximum: MAX_MILESTONE_INDEX }, signer: ACCOUNT },
  },
} as const;

async function upstream<T>(task: () => Promise<T>): Promise<T> {
  try {
    return await task();
  } catch (error) {
    if (error instanceof TwError) throw new ApiError('UPSTREAM_UNAVAILABLE', `Trustless Work: ${error.code}`);
    throw error;
  }
}

export function buildRoutes(deps: BuildDeps): FastifyPluginAsync {
  return async (app) => {
    app.post<{ Body: FundBuild['in']; Reply: FundBuild['out'] }>('/api/escrows/fund/build', { schema: fundSchema }, async (request) => {
      const { escrowId, signer, amount } = request.body;
      const { unsignedXdr } = await upstream(() => deps.buildFund(escrowId, signer, amount));
      return { unsignedXdr };
    });
    app.post<{ Body: ApproveBuild['in']; Reply: ApproveBuild['out'] }>('/api/escrows/approve/build', { schema: approveSchema }, async (request) => {
      const { escrowId, milestoneIndex, signer } = request.body;
      const { unsignedXdr } = await upstream(() => deps.buildApprove(escrowId, signer, [milestoneIndex]));
      return { unsignedXdr };
    });
  };
}
