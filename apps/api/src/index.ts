// Arranque de apps/api (CLAUDE.md §4). B agrega aquí sus plugins de `tw/` y `sponsor/` en `routes`.
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createPool, insertNonce, loadEnv } from '@code-witness/db';
import { loadGateConfig } from './gate/gate-config.ts';
import { a15Routes } from './witness/a15-routes.ts';
import { disputeRoutes } from './dispute/routes.ts';
import { createDisputeDeps } from './dispute/wiring.ts';
import { createWitness } from './gate/gate-wiring.ts';
import { createA15Deps } from './witness/a15-wiring.ts';
import { createTw, createTwOps } from '@code-witness/tw';
import { sponsorRoutes } from './sponsor/routes.ts';
import { createSponsorDeps, loadSponsorConfig, sponsoredApproval } from './sponsor/wiring.ts';
import { buildRoutes } from './tw/routes.ts';
import type { FastifyPluginAsync } from 'fastify';
import { agentRoutes } from './agent/routes.ts';
import { createRunService } from './agent/run-service.ts';
import { createRunServiceDeps } from './agent/wiring.ts';
import { loadConfig, loadLlmConfig, type ApiConfig } from './config.ts';
import { createSignerLoader } from './horizon.ts';
import { buildServer } from './server.ts';
import { createApproversLoader } from './witness/escrow-approvers.ts';
import { nonceRoutes } from './witness/nonce-routes.ts';
import { createPolicyStore } from './witness/policy-store.ts';
import type { RegisterNonceDeps } from './witness/register-nonce.ts';
import type { RegisterSkillDeps } from './witness/register-skill.ts';
import { witnessRoutes } from './witness/routes.ts';

const HOST = '127.0.0.1';

function witnessDeps(config: ApiConfig): RegisterSkillDeps {
  return {
    readSkill: () => readFile(config.skillFilePath, 'utf8'),
    antifraudPubkey: config.antifraudPubkey,
    loadSigners: createSignerLoader({ horizonUrl: config.horizonUrl, fetch }),
    loadApprovers: createApproversLoader(createTw({ baseUrl: config.twBaseUrl, apiKey: config.twApiKey })),
    policies: createPolicyStore(createPool(config.databaseUrl)),
    now: () => new Date(),
  };
}

function nonceDeps(config: ApiConfig): RegisterNonceDeps {
  const tw = createTw({ baseUrl: config.twBaseUrl, apiKey: config.twApiKey });
  const pool = createPool(config.databaseUrl);
  return {
    readEvidence: async (ref) => (await tw.getEscrow(ref.escrowId)).milestones.find((m) => m.index === ref.milestoneIndex)?.evidence ?? null,
    insertNonce: (ref, nonce, invoiceHash) => insertNonce(pool, ref, nonce, invoiceHash),
    randomBytes: (size) => new Uint8Array(randomBytes(size)),
  };
}

/** Un solo createWitness: un solo anclador (mutex) para la compuerta, el agente y la disputa. */
function witnessRoutesOfGate(config: ApiConfig): FastifyPluginAsync[] {
  const pool = createPool(config.databaseUrl);
  const tw = createTw({ baseUrl: config.twBaseUrl, apiKey: config.twApiKey });
  const gate = loadGateConfig(process.env);
  const witness = createWitness(pool, tw, createSignerLoader({ horizonUrl: config.horizonUrl, fetch }), config, gate);
  // BLOQUEADO-HUMANO: falta fijar el proveedor del modelo; sin adaptador, /api/agent/run responde 503.
  const agent = createRunService(createRunServiceDeps({ witness, skillFilePath: config.skillFilePath, llm: null }));
  return [disputeRoutes(createDisputeDeps({ pool, tw, gate, anchorer: witness.anchorer })), agentRoutes(agent)];
}

async function main(): Promise<void> {
  loadEnv(new URL('../.env', import.meta.url));
  const config = loadConfig(process.env);
  const llm = loadLlmConfig(process.env);
  const sponsor = createSponsorDeps(createPool(config.databaseUrl), loadSponsorConfig(process.env));
  const a15 = createA15Deps({
    pool: createPool(config.databaseUrl), tw: createTw({ baseUrl: config.twBaseUrl, apiKey: config.twApiKey }), skillFilePath: config.skillFilePath,
    gate: loadGateConfig(process.env), demoMode: process.env.DEMO_MODE === 'true', submitApproval: sponsoredApproval(sponsor),
  });
  const routes = [witnessRoutes(witnessDeps(config)), nonceRoutes(nonceDeps(config)), a15Routes(a15), ...witnessRoutesOfGate(config)];
  routes.push(sponsorRoutes(sponsor), buildRoutes(createTwOps({ baseUrl: config.twBaseUrl, apiKey: config.twApiKey })));
  const app = await buildServer({ routes, logger: true });
  app.log.warn({ code: 'LLM_ADAPTER_PENDING', model: llm.model }, 'sin adaptador de modelo: POST /api/agent/run responde 503');
  await app.listen({ host: HOST, port: config.port });
}

await main();
