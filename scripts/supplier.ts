// Script del proveedor (B13 / CLAUDE.md §5): corre fuera de apps/api con SUPPLIER_SECRET_KEY.
// Uso: pnpm exec tsx scripts/supplier.ts --escrow C... --milestone 0 [--invoice-file ruta.json]
import { existsSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { createTw, createTwOps } from '@code-witness/tw';
import { Keypair } from '@stellar/stellar-sdk';
import { parseDemoScale } from './lib/deploy-plan.ts';
import { createLogger } from './lib/log.ts';
import { signChecked } from './lib/sign-guard.ts';
import { submitSupplierInvoice, SupplierError } from './lib/supplier-flow.ts';

const envFile = new URL('./.env', import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(envFile);

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`falta ${name} en scripts/.env`);
  return value;
}

function cliFlags(): { escrow?: string; milestone: number; invoiceFile?: string } {
  const { values } = parseArgs({ options: { escrow: { type: 'string' }, milestone: { type: 'string', default: '0' }, 'invoice-file': { type: 'string' } } });
  return { escrow: values.escrow?.trim(), milestone: Number(values.milestone), invoiceFile: values['invoice-file']?.trim() };
}

function defaultInvoice(escrowId: string, milestoneIndex: number, supplier: string): string {
  const scale = parseDemoScale(process.env['DEMO_SCALE']);
  const amount = scale === 'final' ? (milestoneIndex === 2 ? '4.0000000' : '3.0000000') : (milestoneIndex === 2 ? '0.4000000' : '0.3000000');
  return JSON.stringify({ escrowId, milestoneIndex, supplier, amount, risk_score: 10, description: `Factura limpia hito ${milestoneIndex + 1}` });
}

async function postRegisterNonce(apiUrl: string, escrowId: string, milestoneIndex: number): Promise<{ nonce: string; invoiceHash: string }> {
  const res = await fetch(`${apiUrl.replace(/\/+$/, '')}/api/milestones/register-nonce`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ escrowId, milestoneIndex }), signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new SupplierError('NONCE_REGISTER_FAILED', `register-nonce respondió HTTP ${res.status}`);
  return (await res.json()) as { nonce: string; invoiceHash: string };
}

async function main(): Promise<void> {
  const log = createLogger('supplier');
  const args = cliFlags();
  const apiUrl = required('API_URL');
  const escrowId = args.escrow ?? required('ESCROW_CONTRACT_ID');
  const milestoneIndex = args.milestone;
  const supplierKey = Keypair.fromSecret(required('SUPPLIER_SECRET_KEY'));
  const invoiceRaw = args.invoiceFile ? readFileSync(args.invoiceFile, 'utf8') : defaultInvoice(escrowId, milestoneIndex, supplierKey.publicKey());
  const cfg = { baseUrl: required('TW_BASE_URL'), apiKey: required('TW_API_KEY') };
  const [tw, ops] = [createTw(cfg), createTwOps(cfg)];
  const out = await submitSupplierInvoice({ escrowId, milestoneIndex, invoiceRaw }, {
    supplierKey,
    buildAndSignChangeStatus: async (id, idx, evidence) => {
      const built = await ops.buildChangeStatus(id, supplierKey.publicKey(), [{ index: idx, newStatus: 'completed', newEvidence: evidence }]);
      return tw.submit(signChecked(built.unsignedXdr, supplierKey, id));
    },
    registerNonce: (id, idx) => postRegisterNonce(apiUrl, id, idx),
  });
  log('info', 'SUPPLIER_DONE', { escrowId, milestoneIndex, ...out });
}

main().catch((error: unknown) => {
  createLogger('supplier')('error', 'SUPPLIER_FAILED', { message: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
});
