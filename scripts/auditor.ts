// Auditor: resuelve una disputa. La verificación de la prueba Merkle se añade con el bloque 7a.
// Uso: tsx scripts/auditor.ts --escrow C... --milestone 1 --distribute G...=0.1000000 --distribute G...=0.2000000
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type { Distribution } from '@code-witness/contracts';
import { createTw, TW_PROTOCOL_FEE_ACCOUNT } from '@code-witness/tw';
import { Keypair, Networks, TransactionBuilder } from '@stellar/stellar-sdk';
import { resolveDispute, type ResolveRequest, type Signer } from './lib/resolve.ts';
import { netTransfers } from './lib/transfers.ts';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`falta la variable ${name} en scripts/.env`);
  return value;
}

function distribution(raw: string): Distribution {
  const [address, amount, ...rest] = raw.split('=');
  if (!address || !amount || rest.length > 0) throw new Error(`distribución inválida: ${raw}`);
  return { address, amount };
}

function readRequest(): ResolveRequest {
  const { values } = parseArgs({ options: { escrow: { type: 'string' }, milestone: { type: 'string' }, distribute: { type: 'string', multiple: true } } });
  const milestoneIndex = Number(values.milestone);
  if (!values.escrow || !values.milestone || !Number.isInteger(milestoneIndex) || !values.distribute) {
    throw new Error('uso: --escrow C... --milestone N --distribute G...=monto');
  }
  return { escrowId: values.escrow, milestoneIndex, distributions: values.distribute.map(distribution) };
}

function keypairSigner(secret: string): Signer {
  const keypair = Keypair.fromSecret(secret);
  return {
    publicKey: keypair.publicKey(),
    sign: (unsignedXdr) => {
      const transaction = TransactionBuilder.fromXDR(unsignedXdr, Networks.TESTNET);
      transaction.sign(keypair);
      return transaction.toXDR();
    },
  };
}

async function main(): Promise<void> {
  const envFile = new URL('./.env', import.meta.url);
  if (existsSync(envFile)) process.loadEnvFile(fileURLToPath(envFile));
  const request = readRequest();
  const outcome = await resolveDispute(request, {
    tw: createTw({ baseUrl: required('TW_BASE_URL'), apiKey: required('TW_API_KEY') }),
    signer: keypairSigner(required('AUDITOR_SECRET_KEY')),
    feeAccount: TW_PROTOCOL_FEE_ACCOUNT,
    nowSeconds: () => Math.floor(Date.now() / 1000),
  });
  console.log(`resolución ${outcome.status}: https://stellar.expert/explorer/testnet/tx/${outcome.hash}`);
  if (outcome.status !== 'SUCCESS') {
    console.log('No reintentar: comprobar el hash en la red antes de cualquier otra acción.');
    process.exitCode = 1;
    return;
  }
  for (const line of await netTransfers(required('STELLAR_HORIZON_URL'), outcome.hash)) console.log(line);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
