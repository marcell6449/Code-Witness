// Devuelve USDC de testnet de SUPPLIER y PLATFORM a la tesorería de ensayo (TEST_TREASURY_PUBKEY) o a --to G….
// Uso: tsx scripts/recycle-usdc.ts [--to G...] [--keep 0.5] [--apply]   (sin --apply solo informa)
// Una cuenta Cavos de tesorería también sirve de destino con --to, si ya tiene trustline de USDC.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Horizon, Keypair, Networks, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import { createLogger } from './lib/log.ts';
import { parseRecycleArgs, recycleUsdc, type AccountView, type RecycleDeps } from './lib/recycle.ts';

const SOURCES = ['SUPPLIER_SECRET_KEY', 'PLATFORM_SECRET_KEY'] as const;

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`falta la variable ${name} en scripts/.env`);
  return value;
}

function deps(horizonUrl: string): RecycleDeps {
  const server = new Horizon.Server(horizonUrl);
  return {
    loadAccount: async (id) => {
      const response = await fetch(`${horizonUrl}/accounts/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(20_000) });
      if (!response.ok) throw new Error(`Horizon /accounts/${id} respondió ${response.status}`);
      return (await response.json()) as AccountView;
    },
    submit: async (envelope) => {
      const tx = TransactionBuilder.fromXDR(envelope, Networks.TESTNET);
      if (!(tx instanceof Transaction)) throw new Error('se esperaba una transacción v1');
      return { hash: (await server.submitTransaction(tx)).hash };
    },
    usdcIssuer: required('USDC_ISSUER'),
    log: createLogger('recycle-usdc'),
  };
}

async function main(): Promise<void> {
  const envFile = new URL('./.env', import.meta.url);
  if (existsSync(envFile)) process.loadEnvFile(fileURLToPath(envFile));
  const args = parseRecycleArgs(process.argv.slice(2));
  const signers = SOURCES.map((name) => Keypair.fromSecret(required(name)));
  const to = args.to ?? required('TEST_TREASURY_PUBKEY');
  const results = await recycleUsdc({ apply: args.apply, to, keep: args.keep }, signers, deps(required('STELLAR_HORIZON_URL')));
  if (!args.apply) console.log('Modo informe: nada enviado. Repetir con --apply para enviar.');
  if (results.some((r) => r.error !== null)) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
