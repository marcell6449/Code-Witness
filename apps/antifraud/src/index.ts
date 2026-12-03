// Arranque de apps/antifraud (:4002).
import { randomBytes } from 'node:crypto';
import { createPool, findNonce, insertReceipt, invoiceUsedElsewhere, loadEnv } from '@code-witness/db';
import { createTw } from '@code-witness/tw';
import { loadConfig } from './config.ts';
import { buildServer } from './server.ts';

const HOST = '127.0.0.1';

async function main(): Promise<void> {
  loadEnv(new URL('../.env', import.meta.url));
  const config = loadConfig(process.env);
  const pool = createPool(config.databaseUrl);
  const tw = createTw({ baseUrl: config.twBaseUrl, apiKey: config.twApiKey });
  const app = await buildServer({
    findNonce: (ref) => findNonce(pool, ref),
    invoiceUsedElsewhere: (ref, hash) => invoiceUsedElsewhere(pool, ref, hash),
    readMilestone: async (ref) => (await tw.getEscrow(ref.escrowId)).milestones.find((m) => m.index === ref.milestoneIndex) ?? null,
    insertReceipt: (receipt) => insertReceipt(pool, receipt),
    signer: config.signer, riskList: config.riskList, now: () => new Date(),
    randomBytes: (size) => new Uint8Array(randomBytes(size)),
  }, true);
  await app.listen({ host: HOST, port: config.port });
}

await main();
