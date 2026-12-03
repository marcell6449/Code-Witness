// POST /api/tx/sponsor-and-submit (packages/contracts, dueño B). Cuerpo estricto: fund sin hito, approve con hito.
import type { ApiContract } from '@code-witness/contracts';
import type { FastifyPluginAsync } from 'fastify';
import { ApiError } from '../errors.ts';
import { SponsorError } from './errors.ts';
import { sponsorAndSubmit, type SponsorDeps, type SponsorRequest } from './sponsor.ts';

type SponsorSubmit = ApiContract['POST /api/tx/sponsor-and-submit'];

const CONTRACT = '^C[A-Z2-7]{55}$';
const BASE64 = '^[A-Za-z0-9+/]+={0,2}$';
const MAX_XDR_LENGTH = 32_768;
const MAX_MILESTONE_INDEX = 4;

const common = {
  escrowId: { type: 'string', pattern: CONTRACT },
  signedXdr: { type: 'string', pattern: BASE64, minLength: 1, maxLength: MAX_XDR_LENGTH },
} as const;

const sponsorSchema = {
  body: {
    oneOf: [
      { type: 'object', additionalProperties: false, required: ['action', 'escrowId', 'signedXdr'], properties: { action: { const: 'fund' }, ...common } },
      {
        type: 'object', additionalProperties: false, required: ['action', 'escrowId', 'milestoneIndex', 'signedXdr'],
        properties: { action: { const: 'approve' }, milestoneIndex: { type: 'integer', minimum: 0, maximum: MAX_MILESTONE_INDEX }, ...common },
      },
    ],
  },
} as const;

/** SponsorError → ApiError con el mismo código (errors.ts fija el estado HTTP). */
export function toApiError(error: unknown): unknown {
  return error instanceof SponsorError ? new ApiError(error.code, error.detail) : error;
}

function toRequest(body: SponsorSubmit['in']): SponsorRequest {
  if (body.action === 'fund') return { action: 'fund', escrowId: body.escrowId, signedXdr: body.signedXdr };
  if (body.milestoneIndex === undefined) throw new ApiError('INVALID_BODY', 'approve exige milestoneIndex');
  return { action: 'approve', escrowId: body.escrowId, milestoneIndex: body.milestoneIndex, signedXdr: body.signedXdr };
}

export function sponsorRoutes(deps: SponsorDeps): FastifyPluginAsync {
  return async (app) => {
    app.post<{ Body: SponsorSubmit['in']; Reply: SponsorSubmit['out'] }>('/api/tx/sponsor-and-submit', { schema: sponsorSchema }, async (request) => {
      try {
        const result = await sponsorAndSubmit(toRequest(request.body), deps);
        request.log.info({ escrowId: request.body.escrowId, action: request.body.action, hash: result.hash, status: result.status }, 'patrocinio enviado');
        return result;
      } catch (error) {
        throw toApiError(error);
      }
    });
  };
}
