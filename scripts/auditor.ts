// Auditor: verifica pruebas Merkle contra el ledger con implementación propia (lib/merkle-audit.ts, sin
// @code-witness/core) y, si todas pasan, resuelve la disputa y muestra el neto recibido.
// Uso: tsx scripts/auditor.ts --escrow C... --milestone 1 --verify 101 --verify 102 //        --distribute G...=0.1000000 --distribute G...=0.2000000   (sin --distribute solo verifica)
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type { Distribution } from '@code-witness/contracts';
import { createTw, TW_PROTOCOL_FEE_ACCOUNT } from '@code-witness/tw';
import { Keypair, Networks, TransactionBuilder } from '@stellar/stellar-sdk';
import { auditLeaf } from './lib/merkle-audit.ts';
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

interface AuditorArgs { request: ResolveRequest; verify: number[] }

function readArgs(): AuditorArgs {
  const { values } = parseArgs({ options: { escrow: { type: 'string' }, milestone: { type: 'string' }, distribute: { type: 'string', multiple: true }, verify: { type: 'string', multiple: true } } });
  const milestoneIndex = Number(values.milestone);
  const verify = (values.verify ?? []).map(Number);
  if (!values.escrow || !values.milestone || !Number.isInteger(milestoneIndex) || !verify.every((seq) => Number.isSafeInteger(seq) && seq > 0)) {
    throw new Error('uso: --escrow C... --milestone N [--verify global_seq]... [--distribute G...=monto]...');
  }
  if (verify.length === 0 && !values.distribute) throw new Error('nada que hacer: indicar --verify o --distribute');
  return { request: { escrowId: values.escrow, milestoneIndex, distributions: (values.distribute ?? []).map(distribution) }, verify };
}

async function verifyAll(escrowId: string, seqs: number[]): Promise<boolean> {
  let ok = true;
  for (const globalSeq of seqs) {
    const audit = await auditLeaf({ apiUrl: required('API_URL'), horizonUrl: required('STELLAR_HORIZON_URL'), escrowId, globalSeq, anchorPubkey: process.env.ANCHOR_PUBKEY || undefined });
    audit.lines.forEach((line) => console.log(`${audit.ok ? 'OK ' : 'FALLA '} ${line}`));
    ok &&= audit.ok;
  }
  return ok;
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
  const { request, verify } = readArgs();
  if (!(await verifyAll(request.escrowId, verify))) {
    console.log('Alguna prueba no coincide con el ledger: no se resuelve la disputa.');
    process.exitCode = 1;
    return;
  }
  if (request.distributions.length === 0) return;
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
