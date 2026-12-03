// Rutas de A en apps/api (README: `src/witness/`). Contrato: ApiContract['POST /api/escrows/register-skill'].
import type { ApiContract } from '@code-witness/contracts';
import type { FastifyPluginAsync } from 'fastify';
import { registerSkill, type RegisterSkillDeps } from './register-skill.ts';

type RegisterSkill = ApiContract['POST /api/escrows/register-skill'];

const ACCOUNT = '^G[A-Z2-7]{55}$';
const CONTRACT = '^C[A-Z2-7]{55}$';
/** 64 bytes Ed25519 en base64 con relleno: 88 caracteres. */
const SIGNATURE_BASE64 = '^[A-Za-z0-9+/]{86}==$';
const MAX_SIGNED_PAYLOAD = 512;

const registerSkillSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['escrowId', 'treasuryAccount', 'controlPubkey', 'signedPayload', 'signature'],
    properties: {
      escrowId: { type: 'string', pattern: CONTRACT },
      treasuryAccount: { type: 'string', pattern: ACCOUNT },
      controlPubkey: { type: 'string', pattern: ACCOUNT },
      signedPayload: { type: 'string', minLength: 1, maxLength: MAX_SIGNED_PAYLOAD },
      signature: { type: 'string', pattern: SIGNATURE_BASE64 },
    },
  },
} as const;

export function witnessRoutes(deps: RegisterSkillDeps): FastifyPluginAsync {
  return async (app) => {
    app.post<{ Body: RegisterSkill['in']; Reply: RegisterSkill['out'] }>(
      '/api/escrows/register-skill',
      { schema: registerSkillSchema },
      async (request) => {
        const { policyId } = await registerSkill(request.body, deps);
        request.log.info({ escrowId: request.body.escrowId, policyId }, 'política activa reemplazada');
        return { ok: true };
      },
    );
  };
}
