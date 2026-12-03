// Ruta Fastify POST /api/tx/sponsor-and-submit (CLAUDE.md §8 y §13).
import type { FastifyPluginAsync } from 'fastify';
import type { ApiError } from '@code-witness/contracts';
import { sponsorAndSubmit, SponsorError, type SponsorDeps, type SponsorRequest } from './sponsor.ts';

const CONTRACT_ID = /^C[A-Z2-7]{55}$/;

function parseSponsorRequest(body: unknown): SponsorRequest {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new SponsorError('INVALID_REQUEST', 'el cuerpo debe ser un objeto JSON');
  }
  const rec = body as Record<string, unknown>;
  const action = rec['action'];
  if (action !== 'fund' && action !== 'approve') throw new SponsorError('INVALID_REQUEST', 'action debe ser fund o approve');
  const escrowId = rec['escrowId'];
  if (typeof escrowId !== 'string' || !CONTRACT_ID.test(escrowId)) throw new SponsorError('INVALID_REQUEST', 'escrowId inválido');
  const signedXdr = rec['signedXdr'];
  if (typeof signedXdr !== 'string' || signedXdr.trim() === '') throw new SponsorError('INVALID_REQUEST', 'falta signedXdr');
  const idx = rec['milestoneIndex'];
  if (action === 'approve' && (typeof idx !== 'number' || !Number.isSafeInteger(idx) || idx < 0)) {
    throw new SponsorError('INVALID_REQUEST', 'approve exige milestoneIndex entero no negativo');
  }
  if (idx !== undefined && (typeof idx !== 'number' || !Number.isSafeInteger(idx) || idx < 0)) {
    throw new SponsorError('INVALID_REQUEST', 'milestoneIndex inválido');
  }
  return { action, escrowId, signedXdr, ...(idx !== undefined ? { milestoneIndex: idx } : {}) };
}

function toHttpError(error: unknown): { status: number; body: ApiError } {
  if (error instanceof SponsorError) {
    const status = error.code === 'POLICY_NOT_FOUND' ? 404 : 400;
    return { status, body: { error: { code: error.code, message: error.message } } };
  }
  return { status: 500, body: { error: { code: 'SPONSOR_FAILED', message: 'error interno al patrocinar transacción' } } };
}

export function sponsorRoutes(deps: SponsorDeps): FastifyPluginAsync {
  return async (app) => {
    app.post('/api/tx/sponsor-and-submit', async (request, reply) => {
      try {
        return await sponsorAndSubmit(parseSponsorRequest(request.body), deps);
      } catch (error) {
        const mapped = toHttpError(error);
        return reply.code(mapped.status).send(mapped.body);
      }
    });
  };
}
