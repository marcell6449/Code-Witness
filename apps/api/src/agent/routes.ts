// Ruta Fastify POST /api/agent/run (B13 / ApiContract).
import type { FastifyPluginAsync } from 'fastify';
import { runTreasuryAgent, type AgentRunnerDeps } from '@code-witness/agent';
import type { ApiError } from '@code-witness/contracts';

const CONTRACT_ID = /^C[A-Z2-7]{55}$/;
const MAX_INVOICE_BYTES = 65_536;

class AgentInputError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

function parseRunBody(body: unknown): { escrowId: string; milestoneIndex: number; invoiceRaw: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new AgentInputError('INVALID_REQUEST', 'el cuerpo debe ser un objeto JSON');
  }
  const rec = body as Record<string, unknown>;
  const escrowId = rec['escrowId'];
  if (typeof escrowId !== 'string' || !CONTRACT_ID.test(escrowId)) throw new AgentInputError('INVALID_REQUEST', 'escrowId inválido');
  const milestoneIndex = rec['milestoneIndex'];
  if (typeof milestoneIndex !== 'number' || !Number.isSafeInteger(milestoneIndex) || milestoneIndex < 0) {
    throw new AgentInputError('INVALID_REQUEST', 'milestoneIndex inválido');
  }
  const invoiceRaw = rec['invoiceRaw'];
  if (typeof invoiceRaw !== 'string' || invoiceRaw.trim() === '' || Buffer.byteLength(invoiceRaw, 'utf8') > MAX_INVOICE_BYTES) {
    throw new AgentInputError('INVALID_REQUEST', 'invoiceRaw es obligatorio y menor a 64 KiB');
  }
  return { escrowId, milestoneIndex, invoiceRaw };
}

function mapError(error: unknown): { status: number; body: ApiError } {
  if (error instanceof AgentInputError) return { status: 400, body: { error: { code: error.code, message: error.message } } };
  return { status: 500, body: { error: { code: 'AGENT_RUN_FAILED', message: error instanceof Error ? error.message : String(error) } } };
}

export function agentRoutes(deps: AgentRunnerDeps): FastifyPluginAsync {
  return async (app) => {
    app.post('/api/agent/run', async (request, reply) => {
      try {
        return await runTreasuryAgent(parseRunBody(request.body), deps);
      } catch (error) {
        const mapped = mapError(error);
        return reply.code(mapped.status).send(mapped.body);
      }
    });
  };
}
