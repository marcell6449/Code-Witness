// Crea las llaves y cuentas de testnet (CLAUDE.md §13) y las escribe en el .env de cada proceso.
// Escribe primero los .env (para no perder llaves si la red falla) y luego crea en la red solo lo que falta.
// Uso: pnpm seed:testnet [--force]. Sin --force no reemplaza ninguna llave guardada. Nunca imprime secretos.
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Asset, BASE_FEE, Horizon, Keypair, Networks, NotFoundError, Operation, TransactionBuilder, type xdr } from '@stellar/stellar-sdk';
import { fillEnv, parseEnv } from './lib/env-file.ts';
import { createLogger, type Logger } from './lib/log.ts';
import { ENV_TARGETS, type EnvContents, envValues, type EnvTarget, type ResolvedKey, resolveKeys, SeedError } from './lib/seed-keys.ts';

const FRIENDBOT_URL = 'https://friendbot.stellar.org';
const STARTING_BALANCE_XLM = '1000';
const TX_TIMEOUT_SECONDS = 60;

const root = new URL('../', import.meta.url);
const pathOf = (target: string): string => fileURLToPath(new URL(target, root));
const exampleOf = (target: EnvTarget): string => pathOf(target.replace(/\.env(\.local)?$/, '.env.example'));

function required(env: ReadonlyMap<string, string>, name: string): string {
  const value = env.get(name);
  if (!value) throw new Error(`falta ${name} en scripts/.env`);
  return value;
}

function readTargets(): Map<EnvTarget, string> {
  return new Map(ENV_TARGETS.map((target) => {
    if (!existsSync(pathOf(target))) copyFileSync(exampleOf(target), pathOf(target));
    return [target, readFileSync(pathOf(target), 'utf8')];
  }));
}

function writeTargets(texts: ReadonlyMap<EnvTarget, string>, keys: readonly ResolvedKey[], force: boolean, log: Logger): void {
  for (const [target, values] of envValues(keys)) {
    writeFileSync(pathOf(target), fillEnv(texts.get(target) ?? '', values, force));
    log('info', 'ENV_WRITTEN', { file: target, variables: values.size });
  }
}

async function accountExists(horizon: Horizon.Server, publicKey: string): Promise<boolean> {
  try {
    await horizon.loadAccount(publicKey);
    return true;
  } catch (error) {
    if (error instanceof NotFoundError) return false;
    throw error;
  }
}

function signerOf(key: ResolvedKey): Keypair {
  if (key.secret === null) throw new Error(`${key.spec.name}: no hay secreto para firmar`);
  return Keypair.fromSecret(key.secret);
}

async function submit(horizon: Horizon.Server, source: ResolvedKey, signers: Keypair[], ops: xdr.Operation[]) {
  const account = await horizon.loadAccount(source.publicKey);
  const builder = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET }).setTimeout(TX_TIMEOUT_SECONDS);
  ops.forEach((op) => builder.addOperation(op));
  const tx = builder.build();
  tx.sign(...signers);
  return horizon.submitTransaction(tx);
}

async function fundSponsor(horizon: Horizon.Server, sponsor: ResolvedKey, log: Logger): Promise<void> {
  if (await accountExists(horizon, sponsor.publicKey)) return;
  const response = await fetch(`${FRIENDBOT_URL}?addr=${encodeURIComponent(sponsor.publicKey)}`, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Friendbot respondió ${response.status} para ${sponsor.spec.name}`);
  log('info', 'ACCOUNT_FUNDED', { role: sponsor.spec.name, account: sponsor.publicKey });
}

async function createMissing(horizon: Horizon.Server, sponsor: ResolvedKey, keys: readonly ResolvedKey[], log: Logger): Promise<void> {
  const wanted = keys.filter((key) => key.spec.account === 'created');
  const missing = [];
  for (const key of wanted) if (!(await accountExists(horizon, key.publicKey))) missing.push(key);
  if (missing.length === 0) return;
  const ops = missing.map((key) => Operation.createAccount({ destination: key.publicKey, startingBalance: STARTING_BALANCE_XLM }));
  const result = await submit(horizon, sponsor, [signerOf(sponsor)], ops);
  missing.forEach((key) => log('info', 'ACCOUNT_CREATED', { role: key.spec.name, account: key.publicKey, tx: result.hash }));
}

async function hasTrustline(horizon: Horizon.Server, key: ResolvedKey, usdc: Asset): Promise<boolean> {
  const account = await horizon.loadAccount(key.publicKey);
  return account.balances.some((line) => 'asset_code' in line && line.asset_code === usdc.code && 'asset_issuer' in line && line.asset_issuer === usdc.issuer);
}

async function addTrustlines(horizon: Horizon.Server, sponsor: ResolvedKey, keys: readonly ResolvedKey[], usdc: Asset, log: Logger): Promise<void> {
  const missing = [];
  for (const key of keys.filter((item) => item.spec.usdcTrustline)) if (!(await hasTrustline(horizon, key, usdc))) missing.push(key);
  if (missing.length === 0) return;
  const ops = missing.map((key) => Operation.changeTrust({ asset: usdc, source: key.publicKey }));
  const result = await submit(horizon, sponsor, [signerOf(sponsor), ...missing.map(signerOf)], ops);
  missing.forEach((key) => log('info', 'TRUSTLINE_ADDED', { role: key.spec.name, account: key.publicKey, tx: result.hash }));
}

function sponsorOf(keys: readonly ResolvedKey[]): ResolvedKey {
  const sponsor = keys.find((key) => key.spec.account === 'funder');
  if (!sponsor) throw new Error('no hay cuenta que fondee a las demás');
  return sponsor;
}

async function main(): Promise<void> {
  const log = createLogger('seed');
  const force = process.argv.includes('--force');
  const texts = readTargets();
  const parsed: EnvContents = new Map([...texts].map(([target, text]) => [target, parseEnv(text)]));
  const scriptsEnv = parsed.get('scripts/.env') ?? new Map<string, string>();
  const horizon = new Horizon.Server(required(scriptsEnv, 'STELLAR_HORIZON_URL'));
  const usdc = new Asset('USDC', required(scriptsEnv, 'USDC_ISSUER'));
  const keys = resolveKeys(parsed, () => Keypair.random(), force);
  keys.forEach((key) => log('info', key.generated ? 'KEY_GENERATED' : 'KEY_KEPT', { role: key.spec.name, account: key.publicKey }));
  writeTargets(texts, keys, force, log);
  const sponsor = sponsorOf(keys);
  await fundSponsor(horizon, sponsor, log);
  await createMissing(horizon, sponsor, keys, log);
  await addTrustlines(horizon, sponsor, keys, usdc, log);
  log('info', 'SEED_DONE');
}

try {
  await main();
} catch (error) {
  const code = error instanceof SeedError ? error.code : 'SEED_FAILED';
  createLogger('seed')('error', code, { message: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
}
