// Rutas de construcción de XDR en Trustless Work (CLAUDE.md §5 y §13): plugin Fastify.
import type { FastifyPluginAsync } from 'fastify';
import type { ApiError } from '@code-witness/contracts';
import { formatUsdc, toStroops } from '@code-witness/core';
import { TwError, type TwOps } from '@code-witness/tw';

const CONTRACT_ID = /^C[A-Z2-7]{55}$/;
const ACCOUNT_ID = /^G[A-Z2-7]{55}$/;

class InputError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

function asRecord(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new InputError('INVALID_REQUEST', 'el cuerpo debe ser un objeto JSON');
  }
  return body as Record<string, unknown>;
}

function matchPattern(value: unknown, pattern: RegExp, field: string): string {
  if (typeof value !== 'string' || !pattern.test(value)) {
    throw new InputError('INVALID_REQUEST', `${field} inválido`);
  }
  return value;
}

function positiveAmount(value: unknown): string {
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw new InputError('INVALID_REQUEST', 'amount inválido');
  }
  try {
    const formatted = formatUsdc(value);
    if (toStroops(formatted) <= 0n) throw new InputError('INVALID_REQUEST', 'amount debe ser positivo');
    return formatted;
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError('INVALID_REQUEST', error instanceof Error ? error.message : 'amount inválido');
  }
}

function milestoneIndex(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new InputError('INVALID_REQUEST', 'milestoneIndex debe ser entero no negativo');
  }
  return value;
}

function errorReply(error: unknown): { status: number; body: ApiError } {
  if (error instanceof InputError) return { status: 400, body: { error: { code: error.code, message: error.message } } };
  if (error instanceof TwError) return { status: 502, body: { error: { code: error.code, message: error.message } } };
  return { status: 500, body: { error: { code: 'TW_BUILD_FAILED', message: error instanceof Error ? error.message : String(error) } } };
}

export interface TwRoutesDeps { twOps: TwOps }

export function twRoutes(deps: TwRoutesDeps): FastifyPluginAsync {
  return async (app) => {
    app.post('/api/escrows/fund/build', async (request, reply) => {
      try {
        const body = asRecord(request.body);
        const escrowId = matchPattern(body['escrowId'], CONTRACT_ID, 'escrowId');
        const signer = matchPattern(body['signer'], ACCOUNT_ID, 'signer');
        return await deps.twOps.buildFund(escrowId, signer, positiveAmount(body['amount']));
      } catch (error) {
        const mapped = errorReply(error);
        return reply.code(mapped.status).send(mapped.body);
      }
    });

    app.post('/api/escrows/approve/build', async (request, reply) => {
      try {
        const body = asRecord(request.body);
        const escrowId = matchPattern(body['escrowId'], CONTRACT_ID, 'escrowId');
        const signer = matchPattern(body['signer'], ACCOUNT_ID, 'signer');
        return await deps.twOps.buildApprove(escrowId, signer, [milestoneIndex(body['milestoneIndex'])]);
      } catch (error) {
        const mapped = errorReply(error);
        return reply.code(mapped.status).send(mapped.body);
      }
    });
  };
}
