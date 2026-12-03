// Ruta Fastify POST /api/escrows/dispute (CLAUDE.md §7 y §13): idempotente, ancla y envía reason = <alertId>|<merkleRoot>.
import type { FastifyPluginAsync } from 'fastify';
import type { ApiError, MilestoneRef, Tw } from '@code-witness/contracts';
import { Address, Keypair, Networks, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';

const CONTRACT_ID = /^C[A-Z2-7]{55}$/;
const MAX_REASON_LENGTH = 500;

export class DisputeError extends Error {
  constructor(readonly code: string, readonly status: number, message: string) { super(message); }
}

export interface DisputeDeps {
  tw: Tw;
  signerKey: Keypair;
  anchorForDispute: (ref: MilestoneRef) => Promise<{ alertId: string; merkleRoot: string }>;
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

function signDisputeXdr(unsignedXdr: string, signer: Keypair, contractId: string): string {
  const tx = TransactionBuilder.fromXDR(unsignedXdr, Networks.TESTNET);
  if (!(tx instanceof Transaction) || tx.signatures.length > 0 || tx.source !== signer.publicKey()) {
    throw new DisputeError('INVALID_DISPUTE_XDR', 502, 'el XDR de disputa no cumple los controles mínimos');
  }
  const [op, ...rest] = tx.operations;
  if (!op || rest.length > 0 || op.type !== 'invokeHostFunction' || op.func.switch().name !== 'hostFunctionTypeInvokeContract') {
    throw new DisputeError('INVALID_DISPUTE_XDR', 502, 'operación de disputa inesperada');
  }
  if (Address.fromScAddress(op.func.invokeContract().contractAddress()).toString() !== contractId) {
    throw new DisputeError('INVALID_DISPUTE_XDR', 502, 'contrato de disputa distinto al escrow');
  }
  tx.sign(signer);
  return tx.toXDR();
}

async function openDispute(ref: MilestoneRef, deps: DisputeDeps): Promise<{ hash: string; reason: string }> {
  const escrow = await deps.tw.getEscrow(ref.escrowId);
  const milestone = escrow.milestones[ref.milestoneIndex];
  if (!milestone) throw new DisputeError('MILESTONE_NOT_FOUND', 404, 'el hito no existe en el escrow');
  if (milestone.disputed) throw new DisputeError('ALREADY_DISPUTED', 409, 'el hito ya está en disputa');
  if (milestone.released || milestone.resolved) throw new DisputeError('MILESTONE_CLOSED', 409, 'el hito ya fue cerrado');
  const { alertId, merkleRoot } = await deps.anchorForDispute(ref);
  const reason = `${alertId}|${merkleRoot}`.slice(0, MAX_REASON_LENGTH);
  const built = await deps.tw.buildDispute(ref.escrowId, ref.milestoneIndex, deps.signerKey.publicKey(), reason);
  const outcome = await deps.tw.submit(signDisputeXdr(built.unsignedXdr, deps.signerKey, ref.escrowId));
  if (outcome.status !== 'SUCCESS') throw new DisputeError('DISPUTE_NOT_CONFIRMED', 502, `estado ${outcome.status} (${outcome.hash})`);
  return { hash: outcome.hash, reason };
}

function toReply(error: unknown): { status: number; body: ApiError } {
  if (error instanceof DisputeError) return { status: error.status, body: { error: { code: error.code, message: error.message } } };
  return { status: 500, body: { error: { code: 'DISPUTE_FAILED', message: error instanceof Error ? error.message : String(error) } } };
}

export function disputeRoutes(deps: DisputeDeps): FastifyPluginAsync {
  return async (app) => {
    app.post('/api/escrows/dispute', async (request, reply) => {
      try {
        return await openDispute(parseBody(request.body), deps);
      } catch (error) {
        const mapped = toReply(error);
        return reply.code(mapped.status).send(mapped.body);
      }
    });
  };
}
