// Rutas de A en apps/api: aprobación humana, trazas, prueba Merkle y ataques (solo DEMO_MODE=true).
import type { ApiContract } from '@code-witness/contracts';
import type { FastifyPluginAsync } from 'fastify';
import { ATTACKS, runAttack, type AttackDeps, type AttackName } from './attacks.ts';
import { humanChallenge, submitHumanApproval, type HumanApprovalDeps } from './human-approval.ts';
import { proofFor, witnessOf, type WitnessViewDeps } from './witness-view.ts';

const CONTRACT = '^C[A-Z2-7]{55}$';
const milestoneRef = {
  type: 'object', additionalProperties: false, required: ['escrowId', 'milestoneIndex'],
  properties: { escrowId: { type: 'string', pattern: CONTRACT }, milestoneIndex: { type: 'integer', minimum: 0, maximum: 4 } },
} as const;
const challengeQuery = {
  type: 'object', additionalProperties: false, required: ['escrowId', 'milestoneIndex'],
  properties: { escrowId: { type: 'string', pattern: CONTRACT }, milestoneIndex: { type: 'string', pattern: '^[0-4]$' } },
} as const;
const approvalBody = {
  type: 'object', additionalProperties: false, required: ['canonical', 'signature', 'controlPubkey', 'signedXdr'],
  properties: {
    canonical: { type: 'string', minLength: 2, maxLength: 2048 }, signature: { type: 'string', pattern: '^[A-Za-z0-9+/]{86}==$' },
    controlPubkey: { type: 'string', pattern: '^G[A-Z2-7]{55}$' }, signedXdr: { type: 'string', minLength: 1, maxLength: 16384 },
  },
} as const;

export interface A15Deps { human: HumanApprovalDeps; witness: WitnessViewDeps; attacks: AttackDeps | null }

type Human = ApiContract['POST /api/escrows/human-approval'];

export function a15Routes(deps: A15Deps): FastifyPluginAsync {
  return async (app) => {
    app.get<{ Querystring: { escrowId: string; milestoneIndex: string } }>('/api/escrows/human-approval/challenge', { schema: { querystring: challengeQuery } },
      (request) => humanChallenge({ escrowId: request.query.escrowId, milestoneIndex: Number(request.query.milestoneIndex) }, deps.human));
    app.post<{ Body: Human['in']; Reply: Human['out'] }>('/api/escrows/human-approval', { schema: { body: approvalBody } }, async (request) => {
      const result = await submitHumanApproval(request.body, deps.human);
      request.log.info({ receiptId: result.receiptId, hash: result.hash, status: result.status }, 'aprobación humana registrada y enviada');
      return result;
    });
    app.get<{ Params: { escrowId: string } }>('/api/witness/:escrowId', { schema: { params: { type: 'object', properties: { escrowId: { type: 'string', pattern: CONTRACT } } } } },
      (request) => witnessOf(request.params.escrowId, deps.witness));
    app.get<{ Params: { escrowId: string; globalSeq: string } }>('/api/witness/:escrowId/proof/:globalSeq',
      { schema: { params: { type: 'object', properties: { escrowId: { type: 'string', pattern: CONTRACT }, globalSeq: { type: 'string', pattern: '^[1-9][0-9]{0,15}$' } } } } },
      (request) => proofFor(request.params.escrowId, Number(request.params.globalSeq), deps.witness));
    const attacks = deps.attacks;
    app.get('/api/demo', async () => ({ demoMode: attacks !== null }));
    if (attacks === null) return;
    app.post<{ Params: { name: string }; Body: { escrowId: string; milestoneIndex: number } }>('/api/attacks/:name',
      { schema: { params: { type: 'object', properties: { name: { type: 'string', enum: [...ATTACKS] } } }, body: milestoneRef } },
      async (request) => {
        await runAttack(request.params.name as AttackName, request.body, attacks);
        request.log.warn({ attack: request.params.name, ...request.body }, 'ataque de demo ejecutado');
        return { ok: true as const };
      });
  };
}
