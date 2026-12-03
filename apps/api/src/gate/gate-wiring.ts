// Ensambla la compuerta real de apps/api: BD, SKILL.md del disco, Horizon, GET on-chain de TW y RPC.
// Un solo anclador (con su mutex) para la compuerta y para el anclaje al terminar cada corrida.
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import type { CreateAgentDeps, EscrowView, Tw } from '@code-witness/contracts';
import {
  createAnchorer, createHorizonAnchorReader, createMemoryWriter, createStellarAnchorChain, skillPolicyHash, withGate,
  type AnchorChain, type Anchorer, type GateDeps, type GateSnapshot, type HorizonAnchorReader, type MilestoneRef, type OnchainMilestone,
} from '@code-witness/core';
import {
  activePolicy, batchByRoot, consumeReservation, createAnchorStore, createMemoryStore, findNonce, insertAudit, latestReceipts,
  locateBatches, readStream, recordAction, releaseReservation, reserve, updateAction,
} from '@code-witness/db';
import { Networks, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import type pg from 'pg';
import type { ApiConfig } from '../config.ts';
import type { LoadSigners } from '../horizon.ts';
import { createAgentDepsFactory } from './agent-deps.ts';
import { createAntifraudClient } from './antifraud-client.ts';
import type { GateConfig } from './gate-config.ts';

const GATE_TIMEOUT_MS = 30_000;
const ANCHOR_CONFIRM_MS = 20_000;
const POLL_MS = 1_000;

export interface WitnessWiring { createAgentDeps: CreateAgentDeps; anchorer: Anchorer }

function milestoneOf(escrow: EscrowView, index: number): OnchainMilestone {
  const found = escrow.milestones.find((milestone) => milestone.index === index);
  if (found === undefined) throw new Error(`el hito ${index} no existe en el escrow`);
  return { amount: found.amount, receiver: found.receiver, status: found.status, evidence: found.evidence, approvedBy: found.approvedBy, disputed: found.disputed, released: found.released };
}

function approversOf(escrow: EscrowView): string[] {
  const approvers = escrow.roles.approvers;
  if (!Array.isArray(approvers)) throw new Error('roles.approvers mal formado en el GET del escrow');
  return approvers;
}

interface Sources { pool: pg.Pool; tw: Pick<Tw, 'getEscrow'>; loadSigners: LoadSigners; config: ApiConfig; gate: GateConfig }

function snapshotLoader(s: Sources): GateDeps['loadSnapshot'] {
  return async (ref, citedEntryIds): Promise<GateSnapshot> => {
    const [policy, diskSkill, escrow, receipts, nonce, stream] = await Promise.all([
      activePolicy(s.pool, ref.escrowId), readFile(s.config.skillFilePath, 'utf8'), s.tw.getEscrow(ref.escrowId),
      latestReceipts(s.pool, ref), findNonce(s.pool, ref), readStream(s.pool, ref),
    ]);
    return {
      ref, now: new Date(), antifraudPubkey: s.config.antifraudPubkey, memoryPubkey: s.gate.memorySigner.publicKey(),
      policy, diskSkill, signers: policy === null ? [] : await s.loadSigners(policy.treasuryAccount),
      approvers: approversOf(escrow), milestone: milestoneOf(escrow, ref.milestoneIndex), nonce, receipts,
      memories: stream.rows, head: stream.head, citedEntryIds,
    };
  };
}

function payment(s: Sources, tw: Tw): GateDeps['payment'] {
  return {
    reserve: (ids, ref) => reserve(s.pool, ids, ref),
    release: (ids, ref) => releaseReservation(s.pool, ids, ref),
    consume: (ids, ref) => consumeReservation(s.pool, ids, ref),
    readEvidence: async (ref: MilestoneRef) => milestoneOf(await tw.getEscrow(ref.escrowId), ref.milestoneIndex).evidence,
    buildSigned: async (ref) => {
      const { unsignedXdr } = await tw.buildApproveAndRelease(ref.escrowId, ref.milestoneIndex, s.gate.agent.publicKey());
      const tx = TransactionBuilder.fromXDR(unsignedXdr, Networks.TESTNET);
      if (!(tx instanceof Transaction)) throw new Error('approve-and-release no es una transacción v1');
      tx.sign(s.gate.agent);
      return { signedXdr: tx.toXDR(), txHash: tx.hash().toString('hex') };
    },
    recordAction: (ref, txHash, signedXdr) => recordAction(s.pool, ref, 'approve-and-release', txHash, signedXdr),
    updateAction: (id, status) => updateAction(s.pool, id, status),
    submit: (signedXdr) => tw.submit(signedXdr),
  };
}

/** Acceso al ledger de anclajes: escritura (RPC) y lectura (Horizon). */
export interface LedgerPorts { chain: AnchorChain; reader: HorizonAnchorReader }

function stellarLedger(config: ApiConfig, gate: GateConfig): LedgerPorts {
  return {
    chain: createStellarAnchorChain({ rpcUrl: gate.rpcUrl, anchor: gate.anchor, sinkPubkey: gate.anchorSink }),
    reader: createHorizonAnchorReader({ horizonUrl: config.horizonUrl, anchorPubkey: gate.anchor.publicKey() }),
  };
}

function anchorer(s: Sources, chain: AnchorChain): Anchorer {
  return createAnchorer({
    store: createAnchorStore(s.pool), chain,
    nowSeconds: () => Math.floor(Date.now() / 1000), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    confirmTimeoutMs: ANCHOR_CONFIRM_MS, pollMs: POLL_MS,
  });
}

/** `ledger` solo se inyecta en pruebas; apps/api usa Stellar. */
export function createWitness(
  pool: pg.Pool, tw: Tw, loadSigners: LoadSigners, config: ApiConfig, gateConfig: GateConfig, ledger: LedgerPorts = stellarLedger(config, gateConfig),
): WitnessWiring {
  const sources: Sources = { pool, tw, loadSigners, config, gate: gateConfig };
  const anchors = anchorer(sources, ledger.chain);
  const gate = withGate({
    loadSnapshot: snapshotLoader(sources),
    anchors: {
      anchorPubkey: gateConfig.anchor.publicKey(), anchorNow: () => anchors.anchorNow(),
      locate: (seqs) => locateBatches(pool, seqs), batchByRoot: (root) => batchByRoot(pool, root), ...ledger.reader,
    },
    payment: payment(sources, tw), audit: (record) => insertAudit(pool, 'release', record), timeoutMs: GATE_TIMEOUT_MS,
  });
  const memory = createMemoryWriter({ store: createMemoryStore(pool), signer: gateConfig.memorySigner, randomBytes: (size) => new Uint8Array(randomBytes(size)) });
  const createAgentDeps = createAgentDepsFactory({
    memory, gate, verifyInvoice: createAntifraudClient(gateConfig.antifraudUrl),
    skillPolicyHash: async () => skillPolicyHash(await readFile(config.skillFilePath, 'utf8')),
  });
  return { createAgentDeps, anchorer: anchors };
}
