// Mundo para correr el agente contra la aplicación real: PostgreSQL, createWitness (compuerta, memoria,
// anclador), registro de política, nonce, servicio antifraude y la ruta /api/agent/run, todos reales.
// SIMULADOS (revalidar en testnet): Trustless Work (escrow en memoria) y el ledger de anclajes.
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LlmClient } from '@code-witness/agent';
import type { ApiContract, EscrowView, MilestoneView, Tw } from '@code-witness/contracts';
import {
  prefixedMessageBytes, sha256, skillPolicyHash, skillPolicyMessage, type AnchorChain, type HorizonAnchorReader, type MilestoneRef,
} from '@code-witness/core';
import { createPool, findNonce, insertNonce, insertReceipt, invoiceUsedElsewhere } from '@code-witness/db';
import { Account, Asset, Keypair, Memo, Networks, Operation, StrKey, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import type pg from 'pg';
import { buildServer as buildAntifraud } from '../../antifraud/src/server.ts';
import { agentRoutes } from '../src/agent/routes.ts';
import { createRunService } from '../src/agent/run-service.ts';
import { createRunServiceDeps } from '../src/agent/wiring.ts';
import { createWitness, type LedgerPorts, type WitnessWiring } from '../src/gate/gate-wiring.ts';
import { buildServer } from '../src/server.ts';
import { createA15Deps, sponsorPending } from '../src/witness/a15-wiring.ts';
import { runAttack, type AttackName } from '../src/witness/attacks.ts';
import { createPolicyStore } from '../src/witness/policy-store.ts';
import { registerNonce } from '../src/witness/register-nonce.ts';
import { registerSkill } from '../src/witness/register-skill.ts';

export const keys = {
  agent: Keypair.random(), memory: Keypair.random(), anchor: Keypair.random(), sink: Keypair.random(),
  antifraud: Keypair.random(), control: Keypair.random(), treasury: Keypair.random(), supplier: Keypair.random(),
};
const REHEARSAL_SKILL = new URL('../../../packages/agent/skills/codewitness-escrow-rehearsal/SKILL.md', import.meta.url);
const AMOUNTS = ['0.3000000', '0.3000000', '0.4000000'];

export interface FakeLedger extends LedgerPorts { broken: boolean; sent: Map<string, string> }

function anchorEnvelope(root: Uint8Array, sequence: number): { txHash: string; envelopeXdr: string; memo: string } {
  const tx = new TransactionBuilder(new Account(keys.anchor.publicKey(), String(sequence)), { fee: '100', networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.payment({ destination: keys.sink.publicKey(), asset: Asset.native(), amount: '0.0000001' }))
    .addMemo(Memo.hash(Buffer.from(root))).setTimeout(180).build();
  tx.sign(keys.anchor);
  return { txHash: tx.hash().toString('hex'), envelopeXdr: tx.toXDR(), memo: Buffer.from(root).toString('hex') };
}

/** Ledger SIMULADO: incluye lo que se envía. `broken` hace fallar el envío (el lote queda pending). */
export function fakeLedger(): FakeLedger {
  const built = new Map<string, string>();
  const sent = new Map<string, string>();
  let sequence = Date.now();
  const hashOf = (xdr: string) => new Transaction(xdr, Networks.TESTNET).hash().toString('hex');
  const memoOf = (xdr: string) => (new Transaction(xdr, Networks.TESTNET).memo.value as Buffer).toString('hex');
  const ledger: FakeLedger = { broken: false, sent, chain: undefined as unknown as AnchorChain, reader: undefined as unknown as HorizonAnchorReader };
  ledger.chain = {
    build: async (root) => { sequence += 1; const made = anchorEnvelope(root, sequence); built.set(made.txHash, made.memo); return made; },
    send: async (xdr) => { if (ledger.broken) throw new Error('RPC caído (simulado)'); sent.set(hashOf(xdr), memoOf(xdr)); },
    status: async (txHash) => (sent.has(txHash) ? { status: 'SUCCESS', ledger: 1 } : { status: 'NOT_FOUND' }),
  };
  ledger.reader = {
    anchorTx: async (txHash) => { const memo = sent.get(txHash); return memo === undefined ? null : { successful: true, source: keys.anchor.publicKey(), memoHashHex: memo }; },
    recentAnchors: async () => ({ complete: true, txs: [...sent].reverse().slice(0, 200).map(([txHash, memoHashHex]) => ({ txHash, memoHashHex })) }),
  };
  return ledger;
}

export interface Escrow { id: string; milestones: MilestoneView[]; submitted: string[]; submitStatus: 'SUCCESS' | 'UNKNOWN'; afterSubmit: () => void }

function newEscrow(): Escrow {
  const milestones = AMOUNTS.map((amount, index) => ({
    index, amount, receiver: keys.supplier.publicKey(), status: 'completed', evidence: '', approvalsTarget: index === 2 ? 2 : 1,
    approvedBy: [], disputed: false, resolved: false, released: false,
  }));
  return { id: StrKey.encodeContract(randomBytes(32)), milestones, submitted: [], submitStatus: 'SUCCESS', afterSubmit: () => undefined };
}

function releaseXdr(index: number): string {
  return new TransactionBuilder(new Account(keys.agent.publicKey(), '1'), { fee: '100', networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.manageData({ name: 'release', value: `${index}:${randomBytes(8).toString('hex')}` }))
    .setTimeout(180).build().toXDR();
}

/** Trustless Work SIMULADO: `submit` exige la firma de AGENT y solo entonces marca el hito liberado. */
function fakeTw(escrow: Escrow): Tw {
  const view = (): EscrowView => ({
    contractId: escrow.id, roles: { approvers: [keys.agent.publicKey(), keys.treasury.publicKey()] }, balance: '1.0000000',
    milestones: escrow.milestones.map((milestone) => ({ ...milestone })),
  });
  return {
    getEscrow: async () => view(),
    buildApproveAndRelease: async (_id, index) => ({ unsignedXdr: releaseXdr(index) }),
    buildDispute: async () => { throw new Error('sin disputa en este mundo'); },
    buildResolveDispute: async () => { throw new Error('sin resolución en este mundo'); },
    submit: async (signedXdr) => {
      const tx = new Transaction(signedXdr, Networks.TESTNET);
      const [signature] = tx.signatures;
      if (signature === undefined || !keys.agent.verify(tx.hash(), signature.signature())) throw new Error('sin la firma de AGENT');
      const data = tx.operations[0];
      const index = data?.type === 'manageData' ? Number(String(data.value).split(':')[0]) : -1;
      escrow.submitted.push(tx.hash().toString('hex'));
      const target = escrow.milestones[index];
      if (target !== undefined && escrow.submitStatus === 'SUCCESS') target.released = true;
      escrow.afterSubmit();
      return { hash: tx.hash().toString('hex'), status: escrow.submitStatus };
    },
  };
}

export function invoice(extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    numero: `F-${randomBytes(6).toString('hex')}`, proveedor: 'Suministros del Valle', cuenta_proveedor: keys.supplier.publicKey(),
    monto_usdc: AMOUNTS[0], risk_score: 4, ...extra,
  });
}

async function startAntifraud(pool: pg.Pool, escrows: Map<string, Escrow>) {
  const app = await buildAntifraud({
    findNonce: (ref) => findNonce(pool, ref), invoiceUsedElsewhere: (ref, hash) => invoiceUsedElsewhere(pool, ref, hash),
    readMilestone: async (ref) => escrows.get(ref.escrowId)?.milestones[ref.milestoneIndex] ?? null,
    insertReceipt: (receipt) => insertReceipt(pool, receipt), signer: keys.antifraud, riskList: new Set(),
    now: () => new Date(), randomBytes: (size) => new Uint8Array(randomBytes(size)),
  }, false);
  const url = await app.listen({ host: '127.0.0.1', port: 0 });
  return { app, url };
}

export interface Case {
  ref: MilestoneRef; escrow: Escrow; invoiceRaw: string; skillFile: string; witness: WitnessWiring;
  /** Los ataques reales de la demo (DEMO_MODE), con las mismas dependencias que usa la API. */
  attack(name: AttackName): Promise<void>;
  post(llm: LlmClient): Promise<{ statusCode: number; out: ApiContract['POST /api/agent/run']['out'] }>;
  server(llm: LlmClient): ReturnType<typeof buildServer>;
}

async function writeSkill(): Promise<string> {
  const text = (await readFile(REHEARSAL_SKILL, 'utf8')).replace(/verifier_pubkey: ".*"/, `verifier_pubkey: "${keys.antifraud.publicKey()}"`);
  const file = join(await mkdtemp(join(tmpdir(), 'cw-agente-')), 'SKILL.md');
  await writeFile(file, text, 'utf8');
  return file;
}

/** Política firmada con la clave de control y registrada por la misma función que usa la API. */
async function signPolicy(pool: pg.Pool, escrowId: string, skillFile: string): Promise<void> {
  const hash = skillPolicyHash(await readFile(skillFile, 'utf8'));
  const bytes = skillPolicyMessage({ escrowId, skillPolicyHash: hash, issuedAt: new Date().toISOString() });
  await registerSkill({
    escrowId, treasuryAccount: keys.treasury.publicKey(), controlPubkey: keys.control.publicKey(),
    signedPayload: new TextDecoder().decode(bytes), signature: Buffer.from(keys.control.sign(Buffer.from(prefixedMessageBytes(bytes)))).toString('base64'),
  }, {
    readSkill: () => readFile(skillFile, 'utf8'), antifraudPubkey: keys.antifraud.publicKey(), now: () => new Date(),
    loadSigners: async () => [{ key: keys.control.publicKey(), weight: 1 }], loadApprovers: async () => [keys.treasury.publicKey()],
    policies: createPolicyStore(pool),
  });
}

const MIGRATION = new URL('../../../packages/db/migrations/001_init.sql', import.meta.url);

export interface TestDatabase {
  /** TEST_DATABASE_URL: con este rol corre la aplicación. */
  appUrl: string;
  /** MIGRATE_DATABASE_URL: solo sus credenciales; el esquema se crea siempre en la base de `appUrl`. */
  ownerUrl: string;
}

const inSchema = (base: string, schema: string): string => {
  const url = new URL(base);
  url.searchParams.set('options', `-c search_path=${schema}`);
  return url.toString();
};

/**
 * Esquema propio de esta suite, creado y borrado aquí. Otras suites dejan a propósito lotes alterados o
 * pendientes, y G4 revisa todo lo anclado en la BD: compartir tablas haría fallar cerrado cada pago.
 */
async function isolatedDatabase({ appUrl, ownerUrl }: TestDatabase) {
  const schema = `cw_agente_${randomBytes(6).toString('hex')}`;
  const owner = new URL(ownerUrl);
  owner.pathname = new URL(appUrl).pathname;
  const admin = createPool(inSchema(owner.toString(), schema));
  await admin.query(`CREATE SCHEMA ${schema}`);
  await admin.query(await readFile(MIGRATION, 'utf8'));
  const role = `"${decodeURIComponent(new URL(appUrl).username).replaceAll('"', '""')}"`;
  await admin.query(`GRANT USAGE ON SCHEMA ${schema} TO ${role};
    GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA ${schema} TO ${role};
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${schema} TO ${role}`);
  const pool = createPool(inSchema(appUrl, schema));
  const drop = async () => { await pool.end(); await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end(); };
  return { pool, drop };
}

export async function createWorld(database: TestDatabase) {
  const { pool, drop } = await isolatedDatabase(database);
  const databaseUrl = database.appUrl;
  const escrows = new Map<string, Escrow>();
  const antifraud = await startAntifraud(pool, escrows);
  const ledger = fakeLedger();
  const newCase = async (invoiceRaw = invoice()): Promise<Case> => {
    const escrow = newEscrow();
    escrows.set(escrow.id, escrow);
    const ref = { escrowId: escrow.id, milestoneIndex: 0 };
    const skillFile = await writeSkill();
    await signPolicy(pool, escrow.id, skillFile);
    const first = escrow.milestones[0];
    if (first !== undefined) first.evidence = Buffer.from(sha256(new TextEncoder().encode(invoiceRaw))).toString('hex');
    await registerNonce(ref, { readEvidence: async () => first?.evidence ?? null, insertNonce: (r, n, h) => insertNonce(pool, r, n, h), randomBytes: (size) => new Uint8Array(randomBytes(size)) });
    const tw = fakeTw(escrow);
    const gate = { rpcUrl: 'http://no-se-usa', antifraudUrl: antifraud.url, agent: keys.agent, memorySigner: keys.memory, anchor: keys.anchor, anchorSink: keys.sink.publicKey() };
    const witness = createWitness(pool, tw, async () => [{ key: keys.control.publicKey(), weight: 1 }],
      { port: 0, databaseUrl, horizonUrl: 'http://no-se-usa', twBaseUrl: 'http://no-se-usa', twApiKey: 'x', antifraudPubkey: keys.antifraud.publicKey(), skillFilePath: skillFile },
      gate, ledger);
    const attacks = createA15Deps({ pool, tw, skillFilePath: skillFile, gate, demoMode: true, submitApproval: sponsorPending }).attacks;
    const attack: Case['attack'] = async (name) => { if (attacks !== null) await runAttack(name, ref, attacks); };
    const server = (llm: LlmClient) => buildServer({ routes: [agentRoutes(createRunService(createRunServiceDeps({ witness, skillFilePath: skillFile, llm })))], logger: false });
    const post: Case['post'] = async (llm) => {
      const response = await (await server(llm)).inject({ method: 'POST', url: '/api/agent/run', payload: { ...ref, invoiceRaw } });
      return { statusCode: response.statusCode, out: response.json() };
    };
    return { ref, escrow, invoiceRaw, skillFile, witness, attack, post, server };
  };
  return { pool, ledger, newCase, close: async () => { await antifraud.app.close(); await drop(); } };
}
