// Ruta de A: ApiContract['POST /api/milestones/register-nonce'] (la llama scripts/supplier.ts).
import type { FastifyPluginAsync } from 'fastify';
import { registerNonce, type RegisterNonce, type RegisterNonceDeps } from './register-nonce.ts';

const schema = {
  body: {
    type: 'object', additionalProperties: false, required: ['escrowId', 'milestoneIndex'],
    properties: { escrowId: { type: 'string', pattern: '^C[A-Z2-7]{55}$' }, milestoneIndex: { type: 'integer', minimum: 0, maximum: 4 } },
  },
} as const;

export function nonceRoutes(deps: RegisterNonceDeps): FastifyPluginAsync {
  return async (app) => {
    app.post<{ Body: RegisterNonce['in']; Reply: RegisterNonce['out'] }>('/api/milestones/register-nonce', { schema }, async (request) => {
      const result = await registerNonce(request.body, deps);
      request.log.info({ escrowId: request.body.escrowId, milestoneIndex: request.body.milestoneIndex }, 'nonce registrado');
      return result;
    });
  };
}
