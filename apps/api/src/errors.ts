// Errores tipados de apps/api. Respuesta `ApiError` de packages/contracts: `{ error: { code, message } }`.
import type { ApiError as ApiErrorBody } from '@code-witness/contracts';
import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';

/** Código → estado HTTP. Un código nuevo se agrega aquí y en ningún otro lugar. */
const STATUS = {
  INVALID_BODY: 400,
  INVALID_MESSAGE: 400,
  WRONG_DOMAIN: 400,
  ESCROW_MISMATCH: 400,
  ISSUED_IN_FUTURE: 400,
  INVALID_SIG: 403,
  CONTROL_NOT_SIGNER: 403,
  TREASURY_NOT_APPROVER: 403,
  ACCOUNT_NOT_FOUND: 404,
  NOT_FOUND: 404,
  SKILL_POISONING: 409,
  NONCE_EXISTS: 409,
  EVIDENCE_INVALID: 409,
  UNKNOWN_ISSUER: 409,
  STALE_POLICY: 409,
  POLICY_CONFLICT: 409,
  ALREADY_DISPUTED: 409,
  MILESTONE_CLOSED: 409,
  NO_ALERT: 409,
  NOT_ANCHORED: 409,
  DISPUTE_PENDING: 409,
  SIGNER_NOT_APPROVER: 409,
  NO_ACTIVE_POLICY: 409,
  RUN_IN_PROGRESS: 409,
  XDR_REJECTED: 422,
  FEE_TOO_HIGH: 422,
  SKILL_INVALID: 500,
  INTERNAL: 500,
  UPSTREAM_UNAVAILABLE: 502,
  UPSTREAM_INVALID: 502,
  ANCHOR_FAILED: 502,
  DISPUTE_FAILED: 502,
  DISPUTE_UNCERTAIN: 502,
  ESCROW_UNREADABLE: 502,
  RPC_UNAVAILABLE: 502,
  LLM_ADAPTER_UNAVAILABLE: 503,
} as const;

export type ApiErrorCode = keyof typeof STATUS;

export class ApiError extends Error {
  readonly status: number;

  constructor(readonly code: ApiErrorCode, readonly detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'ApiError';
    this.status = STATUS[code];
  }

  toBody(): ApiErrorBody {
    return { error: { code: this.code, message: this.detail } };
  }
}

/** Fastify valida el cuerpo con JSON Schema antes del handler; su error se traduce a INVALID_BODY. */
function toApiError(error: FastifyError | Error): ApiError {
  if (error instanceof ApiError) return error;
  if ('validation' in error && error.validation) return new ApiError('INVALID_BODY', error.message);
  return new ApiError('INTERNAL', 'error interno; ver el log con el id de la petición');
}

/** Un error inesperado se registra con el id de correlación y nunca expone su detalle al cliente. */
export function errorHandler(error: FastifyError | Error, request: FastifyRequest, reply: FastifyReply): FastifyReply {
  const apiError = toApiError(error);
  if (apiError.code === 'INTERNAL') request.log.error({ err: error }, 'error no controlado');
  else request.log.warn({ code: apiError.code }, apiError.detail);
  return reply.status(apiError.status).send(apiError.toBody());
}

export function notFoundHandler(request: FastifyRequest, reply: FastifyReply): FastifyReply {
  const apiError = new ApiError('NOT_FOUND', `${request.method} ${request.url} no existe`);
  return reply.status(apiError.status).send(apiError.toBody());
}
