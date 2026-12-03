// Arranque de apps/api (CLAUDE.md §4). B agrega aquí sus plugins de `tw/` y `sponsor/` en `routes`.
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createPool, insertNonce, loadEnv } from '@code-witness/db';
import { createTw } from '@code-witness/tw';
import { loadConfig, type ApiConfig } from './config.ts';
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

async function main(): Promise<void> {
  loadEnv(new URL('../.env', import.meta.url));
  const config = loadConfig(process.env);
  const app = await buildServer({ routes: [witnessRoutes(witnessDeps(config)), nonceRoutes(nonceDeps(config))], logger: true });
  await app.listen({ host: HOST, port: config.port });
}

await main();
