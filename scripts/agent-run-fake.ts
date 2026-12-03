// UNA corrida del agente con un MODELO FALSO (guion fijo, no hay LLM) por la ruta real /api/agent/run con la
// configuración de apps/api: compuerta, BD, antifraude, Trustless Work y testnet. SI LA COMPUERTA APRUEBA, PAGA.
// Antes: antifraude encendido, apps/api APAGADA (un solo anclador por BD), política registrada y factura
// subida con scripts/supplier.ts (que la deja en scripts/out/).
import { readFile } from 'node:fs/promises';
import { honestScript, scriptedLlm } from '@code-witness/agent';
import { createPool, loadEnv } from '@code-witness/db';
import { createTw } from '@code-witness/tw';
import { agentRoutes } from '../apps/api/src/agent/routes.ts';
import { createRunService } from '../apps/api/src/agent/run-service.ts';
import { createRunServiceDeps } from '../apps/api/src/agent/wiring.ts';
import { loadConfig } from '../apps/api/src/config.ts';
import { loadGateConfig } from '../apps/api/src/gate/gate-config.ts';
import { createWitness } from '../apps/api/src/gate/gate-wiring.ts';
import { createSignerLoader } from '../apps/api/src/horizon.ts';
import { buildServer } from '../apps/api/src/server.ts';
import { parseAgentRunArgs, type AgentRunArgs } from './lib/agent-run-fake-args.ts';

const BANNER = '*** MODELO FALSO: guion fijo de agente honesto. No hay LLM. La compuerta y testnet son reales. ***';

async function runOnce(args: AgentRunArgs): Promise<void> {
  loadEnv(new URL('../apps/api/.env', import.meta.url));
  const config = loadConfig(process.env);
  const pool = createPool(config.databaseUrl);
  const tw = createTw({ baseUrl: config.twBaseUrl, apiKey: config.twApiKey });
  const witness = createWitness(pool, tw, createSignerLoader({ horizonUrl: config.horizonUrl, fetch }), config, loadGateConfig(process.env));
  const ref = { escrowId: args.escrowId, milestoneIndex: args.milestoneIndex };
  const service = createRunService(createRunServiceDeps({ witness, skillFilePath: config.skillFilePath, llm: scriptedLlm(honestScript(ref)) }));
  const app = await buildServer({ routes: [agentRoutes(service)], logger: false });
  try {
    const response = await app.inject({ method: 'POST', url: '/api/agent/run', payload: { ...ref, invoiceRaw: await readFile(args.invoiceFile, 'utf8') } });
    console.log(JSON.stringify(response.json(), null, 2));
    process.exitCode = response.statusCode === 200 ? 0 : 1;
  } finally {
    await app.close();
    await pool.end();
  }
}

try {
  const args = parseAgentRunArgs(process.argv.slice(2));
  console.log(BANNER);
  await runOnce(args);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
