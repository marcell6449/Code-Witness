// POST /api/agent/run (packages/contracts, dueño B). Entrada estricta: { escrowId, milestoneIndex 0–4,
// invoiceRaw }, sin campos extra. Salida 200: { events, gate, anchor, stop? }: un pago rechazado o una corrida
// parada son resultados, no errores HTTP. Errores { error: { code, message } }: INVALID_BODY 400,
// RUN_IN_PROGRESS 409, LLM_ADAPTER_UNAVAILABLE 503, INTERNAL 500.
import type { FastifyPluginAsync } from 'fastify';
import type { AgentRun, RunService } from './run-service.ts';

/** El mismo tope que aplica antifraude a la factura. */
const MAX_INVOICE_LENGTH = 16 * 1024;
const MAX_MILESTONE_INDEX = 4;

const schema = {
  body: {
    type: 'object', additionalProperties: false, required: ['escrowId', 'milestoneIndex', 'invoiceRaw'],
    properties: {
      escrowId: { type: 'string', pattern: '^C[A-Z2-7]{55}$' },
      milestoneIndex: { type: 'integer', minimum: 0, maximum: MAX_MILESTONE_INDEX },
      invoiceRaw: { type: 'string', minLength: 1, maxLength: MAX_INVOICE_LENGTH },
    },
  },
} as const;

export function agentRoutes(service: RunService): FastifyPluginAsync {
  return async (app) => {
    app.post<{ Body: AgentRun['in']; Reply: AgentRun['out'] }>('/api/agent/run', { schema },
      (request) => service.run(request.body, { runId: request.id, log: request.log }));
  };
}
