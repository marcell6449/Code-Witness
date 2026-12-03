// apps/antifraud (:4002): proceso y llave propios (CLAUDE.md §3). Solo POST /verify-invoice.
import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyError, type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { AntifraudError, verifyInvoice, type VerifyInvoiceDeps, type VerifyInvoiceRequest, type VerifyInvoiceResponse } from './verify-invoice.ts';

const BODY_LIMIT_BYTES = 64 * 1024;
const MAX_INVOICE = 16 * 1024;
const STRICT_AJV = { customOptions: { removeAdditional: false, coerceTypes: false, useDefaults: false, allErrors: false } } as const;

const schema = {
  body: {
    type: 'object', additionalProperties: false,
    required: ['escrowId', 'milestoneIndex', 'skillPolicyHash', 'invoiceRaw'],
    properties: {
      escrowId: { type: 'string', pattern: '^C[A-Z2-7]{55}$' },
      milestoneIndex: { type: 'integer', minimum: 0, maximum: 4 },
      skillPolicyHash: { type: 'string', pattern: '^[0-9a-f]{64}$' },
      invoiceRaw: { type: 'string', minLength: 1, maxLength: MAX_INVOICE },
    },
  },
} as const;

function toReply(error: FastifyError | Error): { status: number; code: string; message: string } {
  if (error instanceof AntifraudError) return { status: error.status, code: error.code, message: error.message };
  if ('validation' in error && error.validation) return { status: 400, code: 'INVALID_BODY', message: error.message };
  return { status: 500, code: 'INTERNAL', message: 'error interno; ver el log con el id de la petición' };
}

export async function buildServer(deps: VerifyInvoiceDeps, logger: FastifyServerOptions['logger']): Promise<FastifyInstance> {
  const app = Fastify({ logger, ajv: STRICT_AJV, bodyLimit: BODY_LIMIT_BYTES, genReqId: () => randomUUID() });
  app.setErrorHandler((error: FastifyError | Error, request, reply) => {
    const { status, code, message } = toReply(error);
    if (status === 500) request.log.error({ err: error }, 'error no controlado');
    else request.log.warn({ code }, message);
    return reply.status(status).send({ error: { code, message } });
  });
  app.post<{ Body: VerifyInvoiceRequest; Reply: VerifyInvoiceResponse }>('/verify-invoice', { schema }, async (request) => {
    const response = await verifyInvoice(request.body, deps);
    request.log.info({ escrowId: request.body.escrowId, milestoneIndex: request.body.milestoneIndex, result: response.result, reasons: response.reasons }, 'recibo emitido');
    return response;
  });
  return app;
}
