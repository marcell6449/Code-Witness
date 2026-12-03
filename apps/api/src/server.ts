// Servidor HTTP de apps/api (CLAUDE.md §4, :4001). Cada grupo de rutas es un plugin: A registra `witness/`,
// B agrega `tw/` y `sponsor/` en index.ts sin tocar este archivo.
import { randomUUID } from 'node:crypto';
import cors from '@fastify/cors';
import Fastify, { type FastifyInstance, type FastifyPluginAsync, type FastifyServerOptions } from 'fastify';
import { errorHandler, notFoundHandler } from './errors.ts';

/** Único origen con acceso (packages/contracts: "CORS solo http://localhost:3000"). */
export const WEB_ORIGIN = 'http://localhost:3000';
const BODY_LIMIT_BYTES = 64 * 1024;
/** Fastify por defecto borra campos extra y convierte tipos; aquí un cuerpo inesperado se rechaza (fail-closed). */
const STRICT_AJV = { customOptions: { removeAdditional: false, coerceTypes: false, useDefaults: false, allErrors: false } } as const;

export interface ServerOptions { routes: FastifyPluginAsync[]; logger: FastifyServerOptions['logger']; }

export async function buildServer({ routes, logger }: ServerOptions): Promise<FastifyInstance> {
  // `reqId` (UUID por petición) es el id de correlación de cada línea de log.
  const app = Fastify({ logger, ajv: STRICT_AJV, bodyLimit: BODY_LIMIT_BYTES, genReqId: () => randomUUID() });
  // Con una lista, un origen ajeno no recibe cabecera CORS (con un texto fijo se enviaría igual).
  await app.register(cors, { origin: [WEB_ORIGIN], methods: ['GET', 'POST'] });
  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler(notFoundHandler);
  for (const route of routes) await app.register(route);
  return app;
}
