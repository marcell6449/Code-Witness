// Ruta Fastify POST /api/escrows/dispute (CLAUDE.md §7 y §13): idempotente, valida XDR completo y bloquea concurrencia.
import type { FastifyPluginAsync } from 'fastify';
import type { ApiError, MilestoneRef, Tw } from '@code-witness/contracts';
import { Address, Keypair, Networks, Transaction, TransactionBuilder, xdr } from '@stellar/stellar-sdk';

const CONTRACT_ID = /^C[A-Z2-7]{55}$/;
const HEX64 = /^[0-9a-f]{64}$/i;
const MAX_REASON_LENGTH = 500;
const MAX_INCLUSION_FEE_STROOPS = 10_000n;
const MAX_RESOURCE_FEE_STROOPS = 2_000_000n;
const MAX_LIFETIME_SECONDS = 330n;
const SOROBAN_EXT = 1;

export class DisputeError extends Error {
  constructor(readonly code: string, readonly status: number, message: string) { super(message); }
}

export interface DisputeDeps {
  tw: Tw;
  signerKey: Keypair;
  anchorForDispute: (ref: MilestoneRef) => Promise<{ alertId: string; merkleRoot: string }>;
  nowSeconds?: () => number;
}

function parseBody(body: unknown): MilestoneRef {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new DisputeError('INVALID_REQUEST', 400, 'cuerpo JSON inválido');
  const rec = body as Record<string, unknown>;
  const escrowId = rec['escrowId'];
  if (typeof escrowId !== 'string' || !CONTRACT_ID.test(escrowId)) throw new DisputeError('INVALID_REQUEST', 400, 'escrowId inválido');
  const milestoneIndex = rec['milestoneIndex'];
  if (typeof milestoneIndex !== 'number' || !Number.isSafeInteger(milestoneIndex) || milestoneIndex < 0) {
    throw new DisputeError('INVALID_REQUEST', 400, 'milestoneIndex inválido');
  }
  return { escrowId, milestoneIndex };
}

function formatDisputeReason(alertId: string, merkleRoot: string): string {
  if (!HEX64.test(merkleRoot)) throw new DisputeError('INVALID_ANCHOR', 502, 'merkleRoot debe ser hex de 64');
  const cleanAlert = alertId.replaceAll('|', '_').trim() || 'alert';
  const maxAlertLen = MAX_REASON_LENGTH - merkleRoot.length - 1;
  return `${cleanAlert.slice(0, maxAlertLen)}|${merkleRoot}`;
}

function parseV1Envelope(unsignedXdr: string): Transaction {
  try {
    const tx = TransactionBuilder.fromXDR(unsignedXdr, Networks.TESTNET);
    if (!(tx instanceof Transaction) || tx.toEnvelope().switch().name !== 'envelopeTypeTx') {
      throw new DisputeError('INVALID_DISPUTE_XDR', 502, 'el XDR de disputa no es una transacción v1');
    }
    return tx;
  } catch (error) {
    if (error instanceof DisputeError) throw error;
    throw new DisputeError('INVALID_DISPUTE_XDR', 502, 'XDR de disputa no decodificable');
  }
}

function assertDisputeHeader(tx: Transaction, signerPubkey: string, nowSeconds: number): void {
  const body = tx.toEnvelope().v1().tx();
  if (tx.signatures.length > 0 || tx.source !== signerPubkey) throw new DisputeError('INVALID_DISPUTE_XDR', 502, 'origen o firmas inválidas');
  if (body.memo().switch().name !== 'memoNone') throw new DisputeError('INVALID_DISPUTE_XDR', 502, 'no se admite memo en disputa');
  const cond = body.cond();
  if (cond.switch().name !== 'precondTime') throw new DisputeError('INVALID_DISPUTE_XDR', 502, 'precondición de tiempo obligatoria');
  const bounds = cond.timeBounds();
  const now = BigInt(nowSeconds);
  const maxTime = BigInt(bounds.maxTime().toString());
  if (BigInt(bounds.minTime().toString()) !== 0n || maxTime <= now || maxTime > now + MAX_LIFETIME_SECONDS) {
    throw new DisputeError('INVALID_DISPUTE_XDR', 502, 'ventana de tiempo inválida o vencida');
  }
  const ext = body.ext();
  if (ext.switch() !== SOROBAN_EXT) throw new DisputeError('INVALID_DISPUTE_XDR', 502, 'falta sorobanData');
  const resourceFee = BigInt(ext.sorobanData().resourceFee().toString());
  const fee = BigInt(tx.fee);
  if (resourceFee < 0n || resourceFee > MAX_RESOURCE_FEE_STROOPS || fee < resourceFee || fee - resourceFee > MAX_INCLUSION_FEE_STROOPS) {
    throw new DisputeError('INVALID_DISPUTE_XDR', 502, 'comisión o resourceFee sobre el tope');
  }
}

function expectedDisputeArgs(signer: string, milestoneIndex: number, reason: string): xdr.ScVal[] {
  return [
    new Address(signer).toScVal(),
    xdr.ScVal.scvVec([xdr.ScVal.scvU32(milestoneIndex)]),
    xdr.ScVal.scvString(reason),
  ];
}

function assertDisputeAuth(auth: xdr.SorobanAuthorizationEntry[], expectedRoot: xdr.InvokeContractArgs): void {
  const [entry, ...extra] = auth;
  if (!entry || extra.length > 0) throw new DisputeError('INVALID_DISPUTE_XDR', 502, 'se exige exactamente una autorización');
  const validCred = entry.credentials().switch().name === 'sorobanCredentialsSourceAccount';
  const root = entry.rootInvocation();
  const rootFn = root.function();
  const sameRoot = rootFn.switch().name === 'sorobanAuthorizedFunctionTypeContractFn'
    && rootFn.contractFn().toXDR('base64') === expectedRoot.toXDR('base64');
  if (!validCred || !sameRoot || root.subInvocations().length > 0) {
    throw new DisputeError('INVALID_DISPUTE_XDR', 502, 'autorización de disputa inválida o con sub-invocaciones');
  }
}

function signDisputeXdr(unsignedXdr: string, signer: Keypair, contractId: string, milestoneIndex: number, reason: string, nowSeconds: number): string {
  const tx = parseV1Envelope(unsignedXdr);
  assertDisputeHeader(tx, signer.publicKey(), nowSeconds);
  const [op, ...rest] = tx.operations;
  if (!op || rest.length > 0 || op.type !== 'invokeHostFunction' || op.source || op.func.switch().name !== 'hostFunctionTypeInvokeContract') {
    throw new DisputeError('INVALID_DISPUTE_XDR', 502, 'operación de disputa inesperada');
  }
  const ic = op.func.invokeContract();
  const wanted = expectedDisputeArgs(signer.publicKey(), milestoneIndex, reason);
  const sameArgs = ic.args().length === wanted.length && wanted.every((w, i) => ic.args()[i]?.toXDR('base64') === w.toXDR('base64'));
  if (Address.fromScAddress(ic.contractAddress()).toString() !== contractId || ic.functionName().toString() !== 'dispute_milestones' || !sameArgs) {
    throw new DisputeError('INVALID_DISPUTE_XDR', 502, 'contrato, función o argumentos distintos de dispute_milestones');
  }
  assertDisputeAuth(op.auth ?? [], ic);
  tx.sign(signer);
  return tx.toXDR();
}

async function openDispute(ref: MilestoneRef, deps: DisputeDeps, inFlight: Set<string>): Promise<{ hash: string; reason: string }> {
  const key = `${ref.escrowId}:${ref.milestoneIndex}`;
  if (inFlight.has(key)) throw new DisputeError('DISPUTE_IN_PROGRESS', 409, 'ya hay una disputa en curso para este hito');
  inFlight.add(key);
  try {
    const escrow = await deps.tw.getEscrow(ref.escrowId);
    const milestone = escrow.milestones[ref.milestoneIndex];
    if (!milestone) throw new DisputeError('MILESTONE_NOT_FOUND', 404, 'el hito no existe en el escrow');
    if (milestone.disputed) throw new DisputeError('ALREADY_DISPUTED', 409, 'el hito ya está en disputa');
    if (milestone.released || milestone.resolved) throw new DisputeError('MILESTONE_CLOSED', 409, 'el hito ya fue cerrado');
    const { alertId, merkleRoot } = await deps.anchorForDispute(ref);
    const reason = formatDisputeReason(alertId, merkleRoot);
    const built = await deps.tw.buildDispute(ref.escrowId, ref.milestoneIndex, deps.signerKey.publicKey(), reason);
    const now = deps.nowSeconds ?? (() => Math.floor(Date.now() / 1000));
    const signed = signDisputeXdr(built.unsignedXdr, deps.signerKey, ref.escrowId, ref.milestoneIndex, reason, now());
    const outcome = await deps.tw.submit(signed);
    if (outcome.status !== 'SUCCESS') throw new DisputeError('DISPUTE_NOT_CONFIRMED', 502, `estado ${outcome.status} (${outcome.hash})`);
    return { hash: outcome.hash, reason };
  } finally {
    inFlight.delete(key);
  }
}

function toReply(error: unknown): { status: number; body: ApiError } {
  if (error instanceof DisputeError) return { status: error.status, body: { error: { code: error.code, message: error.message } } };
  return { status: 500, body: { error: { code: 'DISPUTE_FAILED', message: 'error interno al abrir disputa' } } };
}

export function disputeRoutes(deps: DisputeDeps): FastifyPluginAsync {
  const inFlight = new Set<string>();
  return async (app) => {
    app.post('/api/escrows/dispute', async (request, reply) => {
      try {
        return await openDispute(parseBody(request.body), deps, inFlight);
      } catch (error) {
        const mapped = toReply(error);
        return reply.code(mapped.status).send(mapped.body);
      }
    });
  };
}
