// Mundo honesto para la compuerta: política firmada con Cavos, recibos, memorias, lote anclado y pago simulado.
import { readFileSync } from 'node:fs';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import {
  canonicalBytes, leafHash, prefixedMessageBytes, receiptHashOf, receiptPayload, rootOf, sha256, signAntifraudReceipt,
  skillPolicyHash, skillPolicyMessage, withGate, type ExecutionReceipt, type GateDeps, type GateSnapshot, type LocatedBatch,
  type MilestoneRef, type ReceiptKind, type ReceiptPayload, type SubmitStatus,
} from '../src/index.ts';
import { fakeWriter } from './memory-fakes.ts';

export const NOW = new Date('2026-12-04T15:00:00.000Z');
export const ESCROW = StrKey.encodeContract(Buffer.alloc(32, 6));
export const keys = { antifraud: Keypair.random(), control: Keypair.random(), memory: Keypair.random(), anchor: Keypair.random() };
export const TREASURY = Keypair.random().publicKey();
export const SUPPLIER = Keypair.random().publicKey();
const AGENT = Keypair.random().publicKey();

const SKILL_FILE = new URL('../../agent/skills/codewitness-escrow/SKILL.md', import.meta.url);
export const DISK_SKILL = readFileSync(SKILL_FILE, 'utf8').replace(/verifier_pubkey: ".*"/, `verifier_pubkey: "${keys.antifraud.publicKey()}"`);
const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

/** Hito 0: 3 USDC (solo antifraude). Hito 2: 4 USDC (alto valor: además Cavos y aprobación on-chain). */
export const AMOUNTS: Record<number, string> = { 0: '3.0000000', 1: '3.0000000', 2: '4.0000000' };

function policy() {
  const hash = skillPolicyHash(DISK_SKILL);
  const signedPayload = skillPolicyMessage({ escrowId: ESCROW, skillPolicyHash: hash, issuedAt: '2026-12-03T15:00:00.000Z' });
  return {
    escrowId: ESCROW, skillPolicyHash: Buffer.from(hash, 'hex'), signedPayload, treasuryAccount: TREASURY,
    controlPubkey: keys.control.publicKey(), signature: new Uint8Array(keys.control.sign(Buffer.from(prefixedMessageBytes(signedPayload)))), issuedAt: NOW,
  };
}

const nonceOf = (index: number) => ({ nonce: sha256(Uint8Array.of(index, 1)), invoiceHash: sha256(Uint8Array.of(index, 2)) });

let nextReceiptId = 500;

export function receiptFor(ref: MilestoneRef, kind: ReceiptKind, change: Partial<ReceiptPayload> = {}): ExecutionReceipt {
  const nonce = nonceOf(ref.milestoneIndex);
  const payload = { ...receiptPayload({
    type: kind, escrowId: ref.escrowId, milestoneIndex: ref.milestoneIndex, receiver: SUPPLIER, amount: AMOUNTS[ref.milestoneIndex] ?? '1',
    invoiceHash: hex(nonce.invoiceHash), milestoneNonce: hex(nonce.nonce), skillPolicyHash: skillPolicyHash(DISK_SKILL), result: 'approved',
  }, new Date(NOW.getTime() - 60_000)), ...change };
  const salt = sha256(Uint8Array.of(nextReceiptId % 256));
  const signed = kind === 'antifraud'
    ? signAntifraudReceipt(payload, keys.antifraud, salt)
    : (() => {
      const canonicalPayload = canonicalBytes(payload);
      const signature = new Uint8Array(keys.control.sign(Buffer.from(prefixedMessageBytes(canonicalPayload))));
      return { payload, canonicalPayload, signature, salt, receiptHash: receiptHashOf(salt, canonicalPayload, signature), issuerPubkey: keys.control.publicKey() };
    })();
  nextReceiptId += 1;
  return {
    id: nextReceiptId, globalSeq: nextReceiptId, kind, escrowId: payload.escrowId, milestoneIndex: payload.milestoneIndex, receiver: payload.receiver,
    amount: payload.amount, invoiceHash: nonce.invoiceHash, milestoneNonce: nonce.nonce, skillPolicyHash: sha256(), result: payload.result,
    payload, canonicalPayload: signed.canonicalPayload, salt: signed.salt, receiptHash: signed.receiptHash, issuerPubkey: signed.issuerPubkey,
    signature: signed.signature, issuedAt: new Date(payload.issuedAt), expiresAt: new Date(payload.expiresAt), reservedAt: null, consumedAt: null, batchId: null, leafIndex: null,
  };
}

export async function snapshotFor(milestoneIndex: number): Promise<GateSnapshot> {
  const ref = { escrowId: ESCROW, milestoneIndex };
  const { store, writer } = fakeWriter(keys.memory);
  const first = await writer.remember(ref, 'evidence', 'invoice', { invoice: 'F-1' });
  await writer.remember(ref, 'tool_output', 'tool', { antifraud: 'approved' });
  const highValue = milestoneIndex === 2;
  const nonce = nonceOf(milestoneIndex);
  return {
    ref, now: NOW, antifraudPubkey: keys.antifraud.publicKey(), memoryPubkey: keys.memory.publicKey(), policy: policy(), diskSkill: DISK_SKILL,
    signers: [{ key: keys.control.publicKey(), weight: 1 }], approvers: [AGENT, TREASURY],
    milestone: { amount: AMOUNTS[milestoneIndex] ?? '1', receiver: SUPPLIER, status: 'completed', evidence: hex(nonce.invoiceHash), approvedBy: highValue ? [TREASURY] : [], disputed: false, released: false },
    nonce: { ...nonce, reservedAt: null, consumedAt: null },
    receipts: highValue ? { antifraud: receiptFor(ref, 'antifraud'), human_approval: receiptFor(ref, 'human_approval') } : { antifraud: receiptFor(ref, 'antifraud') },
    memories: store.rows, head: store.heads.get(`${ESCROW}:m${milestoneIndex}`) ?? null, citedEntryIds: [first.entryId],
  };
}

/** Lote confirmado con todas las memorias y recibos de la foto, anclado por ANCHOR. */
export function anchoredBatch(snapshot: GateSnapshot): LocatedBatch {
  const rows = [...snapshot.memories.map((m) => ({ globalSeq: m.globalSeq, hash: m.entryHash })), ...Object.values(snapshot.receipts).map((r) => ({ globalSeq: r.globalSeq, hash: r.receiptHash }))]
    .sort((a, b) => a.globalSeq - b.globalSeq);
  const leaves = rows.map((row, leafIndex) => ({ leafIndex, leafHash: leafHash(row.hash), rowHash: row.hash, globalSeq: row.globalSeq }));
  const merkleRoot = rootOf(leaves.map((leaf) => leaf.leafHash));
  return { batch: { id: 1, merkleRoot, treeSize: leaves.length, txHash: 'anchortx', envelopeXdr: null, status: 'confirmed' }, leaves };
}

export interface World {
  snapshot: GateSnapshot; located: LocatedBatch | null; log: string[]; audits: { ok: boolean; rules: string[] }[];
  reserved: Set<string>; consumed: Set<string>; submitStatus: SubmitStatus | Error | 'hang'; evidence: string; anchorCalls: number;
  memo: string | null; history: { complete: boolean; extraRoot?: string };
  load: 'ok' | Error | 'hang';
  recordError?: Error;
}

export async function world(milestoneIndex = 0): Promise<World> {
  const snapshot = await snapshotFor(milestoneIndex);
  const located = anchoredBatch(snapshot);
  return {
    snapshot, located, log: [], audits: [], reserved: new Set(), consumed: new Set(), submitStatus: 'SUCCESS',
    evidence: snapshot.milestone.evidence, anchorCalls: 0, memo: hex(located.batch.merkleRoot), history: { complete: true }, load: 'ok',
  };
}

const never = <T>(): Promise<T> => new Promise<T>(() => undefined);
const keysOf = (ids: number[], ref: MilestoneRef) => [...ids.map((id) => `r${id}`), `n${ref.escrowId}:${ref.milestoneIndex}`];

function payment(w: World): GateDeps['payment'] {
  return {
    reserve: async (ids, ref) => {
      const wanted = keysOf(ids, ref);
      if (wanted.some((key) => w.reserved.has(key) || w.consumed.has(key))) return false;
      wanted.forEach((key) => w.reserved.add(key));
      w.log.push('reserve');
      return true;
    },
    release: async (ids, ref) => { keysOf(ids, ref).forEach((key) => w.reserved.delete(key)); w.log.push('release'); },
    consume: async (ids, ref) => { keysOf(ids, ref).forEach((key) => w.consumed.add(key)); w.log.push('consume'); },
    readEvidence: async () => w.evidence,
    buildSigned: async () => ({ signedXdr: 'signed', txHash: 'releasetx' }),
    recordAction: async (_ref, txHash) => {
      if (w.recordError !== undefined) throw w.recordError;
      w.log.push(`record ${txHash}`);
      return 1;
    },
    updateAction: async (_id, status) => { w.log.push(`action ${status}`); },
    submit: async () => {
      w.log.push('submit');
      if (w.submitStatus === 'hang') return never();
      if (w.submitStatus instanceof Error) throw w.submitStatus;
      return { hash: 'releasetx', status: w.submitStatus };
    },
  };
}

export function gateFor(w: World, timeoutMs = 50) {
  const deps: GateDeps = {
    loadSnapshot: async () => {
      if (w.load === 'hang') return never();
      if (w.load instanceof Error) throw w.load;
      return w.snapshot;
    },
    anchors: {
      anchorPubkey: keys.anchor.publicKey(),
      anchorNow: async () => { w.anchorCalls += 1; return { status: 'nothing_to_anchor' }; },
      locate: async (seqs) => new Map(w.located === null ? [] : seqs.filter((seq) => w.located?.leaves.some((leaf) => leaf.globalSeq === seq)).map((seq) => [seq, w.located as LocatedBatch])),
      batchByRoot: async (root) => (w.located !== null && root === hex(w.located.batch.merkleRoot) ? w.located : null),
      anchorTx: async () => ({ successful: true, source: keys.anchor.publicKey(), memoHashHex: w.memo }),
      recentAnchors: async () => ({
        complete: w.history.complete,
        txs: [...(w.memo === null ? [] : [{ txHash: 'anchortx', memoHashHex: w.memo }]), ...(w.history.extraRoot ? [{ txHash: 'ajena', memoHashHex: w.history.extraRoot }] : [])],
      }),
    },
    payment: payment(w),
    audit: async (record) => { w.audits.push({ ok: record.ok, rules: record.failures.map((f) => f.rule) }); return w.audits.length; },
    timeoutMs,
  };
  return withGate(deps);
}

export const intentFor = (w: World, extra: Record<string, unknown> = {}) => ({
  escrowId: w.snapshot.ref.escrowId, milestoneIndex: w.snapshot.ref.milestoneIndex, citedEntryIds: w.snapshot.citedEntryIds, ...extra,
});
