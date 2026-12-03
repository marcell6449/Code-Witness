// Ruta de B: ApiContract['POST /api/escrows/dispute'] (la llama el botón "Disputar" de la UI).
// Entrada: { escrowId: C… (56), milestoneIndex: 0–4 }, sin campos extra. Salida 200: { hash, reason } con
// reason = "<alertId>|<merkleRoot hex>". Errores { error: { code, message } }: NOT_FOUND 404; ALREADY_DISPUTED,
// MILESTONE_CLOSED, NO_ALERT, NOT_ANCHORED, DISPUTE_PENDING, SIGNER_NOT_APPROVER 409; ANCHOR_FAILED,
// UPSTREAM_UNAVAILABLE, UPSTREAM_INVALID, DISPUTE_FAILED, DISPUTE_UNCERTAIN 502.
import type { FastifyPluginAsync } from 'fastify';
import { openDispute, type DisputeDeps, type OpenDisputeRoute } from './open-dispute.ts';

const schema = {
  body: {
    type: 'object', additionalProperties: false, required: ['escrowId', 'milestoneIndex'],
    properties: { escrowId: { type: 'string', pattern: '^C[A-Z2-7]{55}$' }, milestoneIndex: { type: 'integer', minimum: 0, maximum: 4 } },
  },
} as const;

export function disputeRoutes(deps: DisputeDeps): FastifyPluginAsync {
  return async (app) => {
    app.post<{ Body: OpenDisputeRoute['in']; Reply: OpenDisputeRoute['out'] }>('/api/escrows/dispute', { schema }, async (request) => {
      const result = await openDispute(request.body, deps);
      request.log.info({ escrowId: request.body.escrowId, milestoneIndex: request.body.milestoneIndex, hash: result.hash }, 'disputa enviada');
      return result;
    });
  };
}
