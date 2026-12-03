// Arranque local de Fastify (:4001) con todas las rutas de B (tw, sponsor, dispute y agent/run).
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import { createAnthropicClient } from '@code-witness/agent';
import { mockAgentDeps } from '@code-witness/contracts/mocks';
import { createPool } from '@code-witness/db';
import { createTw, createTwOps } from '@code-witness/tw';
import { Keypair } from '@stellar/stellar-sdk';
import { agentRoutes, createSponsorDeps, DisputeError, disputeRoutes, sponsorRoutes, twRoutes } from './index.ts';

const envFile = new URL('../.env', import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(envFile);

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`falta ${name} en apps/api/.env`);
  return value;
}

function addCors(app: FastifyInstance): void {
  app.addHook('onRequest', async (req, reply) => {
    reply.header('Access-Control-Allow-Origin', 'http://localhost:3000');
    reply.header('Access-Control-Allow-Headers', 'content-type');
    reply.header('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    if (req.method === 'OPTIONS') return reply.code(204).send();
  });
}

async function registerAgentIfConfigured(app: FastifyInstance): Promise<void> {
  const apiKey = process.env['LLM_API_KEY']?.trim();
  const model = process.env['LLM_MODEL']?.trim();
  if (!apiKey || !model) return;
  const skillFilePath = resolve(fileURLToPath(new URL('..', import.meta.url)), required('SKILL_FILE_PATH'));
  if (!existsSync(skillFilePath)) throw new Error(`SKILL_FILE_PATH no existe: ${skillFilePath}`);
  await app.register(agentRoutes({
    skillFilePath,
    createAgentDeps: (run) => mockAgentDeps(false, run),
    llm: createAnthropicClient({ apiKey, model }),
  }));
}

async function start(): Promise<void> {
  const app = Fastify({ logger: true });
  addCors(app);
  const twCfg = { baseUrl: required('TW_BASE_URL'), apiKey: required('TW_API_KEY') };
  const sponsorDeps = createSponsorDeps({
    pool: createPool(required('DATABASE_URL')), twBaseUrl: twCfg.baseUrl, twApiKey: twCfg.apiKey,
    rpcUrl: required('STELLAR_RPC_URL'), horizonUrl: required('STELLAR_HORIZON_URL'),
    usdcSacId: required('USDC_SAC_ID'), sponsorKey: Keypair.fromSecret(required('SPONSOR_SECRET_KEY')),
  });
  await app.register(twRoutes({ twOps: createTwOps(twCfg) }));
  await app.register(sponsorRoutes(sponsorDeps));
  await app.register(disputeRoutes({
    tw: createTw(twCfg), signerKey: Keypair.fromSecret(required('AGENT_SECRET_KEY')),
    anchorForDispute: async () => { throw new DisputeError('ANCHOR_NOT_CONFIGURED', 503, 'falta conectar anchorNow de A antes de abrir disputas reales'); },
  }));
  await registerAgentIfConfigured(app);
  await app.listen({ port: Number(process.env['PORT'] ?? '4001'), host: '127.0.0.1' });
}

start().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
