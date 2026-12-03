// Arranque local temporal de Fastify (:4001) para probar B06 (fund/build y sponsor-and-submit) antes de I1.
import { existsSync } from 'node:fs';
import Fastify from 'fastify';
import { createPool } from '@code-witness/db';
import { createTwOps } from '@code-witness/tw';
import { Keypair } from '@stellar/stellar-sdk';
import { createSponsorDeps, sponsorRoutes, twRoutes } from './index.ts';

const envFile = new URL('../.env', import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(envFile);

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`falta ${name} en apps/api/.env`);
  return value;
}

async function start(): Promise<void> {
  const app = Fastify({ logger: true });
  app.addHook('onRequest', async (req, reply) => {
    reply.header('Access-Control-Allow-Origin', 'http://localhost:3000');
    reply.header('Access-Control-Allow-Headers', 'content-type');
    reply.header('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    if (req.method === 'OPTIONS') return reply.code(204).send();
  });
  const pool = createPool(required('DATABASE_URL'));
  const twOps = createTwOps({ baseUrl: required('TW_BASE_URL'), apiKey: required('TW_API_KEY') });
  const sponsorDeps = createSponsorDeps({
    pool, twBaseUrl: required('TW_BASE_URL'), twApiKey: required('TW_API_KEY'),
    rpcUrl: required('STELLAR_RPC_URL'), horizonUrl: required('STELLAR_HORIZON_URL'),
    usdcSacId: required('USDC_SAC_ID'), sponsorKey: Keypair.fromSecret(required('SPONSOR_SECRET_KEY')),
  });
  await app.register(twRoutes({ twOps }));
  await app.register(sponsorRoutes(sponsorDeps));
  const port = Number(process.env['PORT'] ?? '4001');
  await app.listen({ port, host: '127.0.0.1' });
}

start().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
