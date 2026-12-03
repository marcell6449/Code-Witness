// CLI del proveedor (CLAUDE.md §14 pasos 3, 5a y 8). Firma como SUPPLIER (scripts/.env); nunca imprime secretos.
// Uso: tsx scripts/supplier.ts --escrow C... --milestone 0 --kind clean   (o --kind 5a para el ataque del hito 2)
// Deja la factura en scripts/out/invoice-<escrow>-m<N>.json (ignorado por git): es el invoiceRaw de /api/agent/run.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createTw, createTwOps } from '@code-witness/tw';
import { Keypair } from '@stellar/stellar-sdk';
import { createLogger } from './lib/log.ts';
import { parseSupplierArgs, runSupplier, type SupplierDeps } from './lib/supplier.ts';

const OUT_DIR = fileURLToPath(new URL('./out/', import.meta.url));
const NONCE_TIMEOUT_MS = 30_000;

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`falta la variable ${name} en scripts/.env`);
  return value;
}

function deps(): SupplierDeps {
  const config = { baseUrl: required('TW_BASE_URL'), apiKey: required('TW_API_KEY') };
  const tw = createTw(config);
  const apiUrl = required('API_URL');
  return {
    getEscrow: (id) => tw.getEscrow(id),
    buildChangeStatus: createTwOps(config).buildChangeStatus,
    submit: (signedXdr) => tw.submit(signedXdr),
    supplier: Keypair.fromSecret(required('SUPPLIER_SECRET_KEY')),
    postNonce: async (body) => {
      const response = await fetch(`${apiUrl}/api/milestones/register-nonce`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(NONCE_TIMEOUT_MS),
      });
      return { status: response.status, body: await response.json().catch(() => null) };
    },
    saveInvoice: async (name, invoiceRaw) => {
      mkdirSync(OUT_DIR, { recursive: true });
      const path = `${OUT_DIR}${name}`;
      writeFileSync(path, invoiceRaw, 'utf8');
      return path;
    },
    log: createLogger('supplier'),
  };
}

async function main(): Promise<void> {
  const envFile = new URL('./.env', import.meta.url);
  if (existsSync(envFile)) process.loadEnvFile(fileURLToPath(envFile));
  const args = parseSupplierArgs(process.argv.slice(2));
  const result = await runSupplier(args, deps());
  console.log(JSON.stringify({ ...args, ...result, explorer: result.txHash === null ? null : `https://stellar.expert/explorer/testnet/tx/${result.txHash}` }));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
