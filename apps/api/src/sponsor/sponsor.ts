// Patrocinio fee-bump CAP-15 y envío por Stellar RPC (CLAUDE.md §8).
// Reutiliza checkTransaction de xdr-guard para V1-V6 sin reimplementarlo; SPONSOR_KEY firma solo el sobre fee-bump.
import { checkTransaction, type ChainState, type XdrExpected } from '@code-witness/core';
import { Keypair, Networks, Transaction, TransactionBuilder, xdr } from '@stellar/stellar-sdk';

export const MIN_FEE_BUMP_BASE_STROOPS = 100n;
export const MAX_FEE_BUMP_BASE_STROOPS = 100_000n;

export type SponsorErrorCode =
  | 'INVALID_REQUEST'
  | 'INVALID_SIGNED_XDR'
  | 'INVALID_ENVELOPE_SIG'
  | 'XDR_REJECTED'
  | 'FEE_BASE_TOO_HIGH'
  | 'POLICY_NOT_FOUND';

export class SponsorError extends Error {
  constructor(readonly code: SponsorErrorCode, message: string) {
    super(message);
    this.name = 'SponsorError';
  }
}

export interface SponsorRequest { action: 'fund' | 'approve'; escrowId: string; milestoneIndex?: number; signedXdr: string }
export interface RpcSendResult { status: string; hash: string }
export type TxStatus = 'SUCCESS' | 'FAILED' | 'UNKNOWN';

export interface SponsorDeps {
  sponsorKey: Keypair;
  loadExpected: (req: SponsorRequest) => Promise<XdrExpected>;
  readChain: (expected: XdrExpected) => Promise<ChainState>;
  sendToRpc: (feeBumpXdr: string) => Promise<RpcSendResult>;
  pollTransaction: (innerHash: string) => Promise<TxStatus>;
}

function parseInnerTransaction(signedXdr: string): Transaction {
  try {
    const tx = TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET);
    if (!(tx instanceof Transaction)) throw new SponsorError('INVALID_SIGNED_XDR', 'se esperaba una transacción v1, no fee-bump');
    return tx;
  } catch (error) {
    if (error instanceof SponsorError) throw error;
    throw new SponsorError('INVALID_SIGNED_XDR', 'XDR no decodificable');
  }
}

function verifySingleControlSignature(tx: Transaction, controlPubkey: string): void {
  const [sig, ...others] = tx.signatures;
  if (!sig || others.length > 0) throw new SponsorError('INVALID_ENVELOPE_SIG', 'se exige exactamente una firma de sobre');
  const key = Keypair.fromPublicKey(controlPubkey);
  const hintMatches = sig.hint().equals(key.signatureHint());
  if (!hintMatches || !key.verify(tx.hash(), sig.signature())) {
    throw new SponsorError('INVALID_ENVELOPE_SIG', 'la firma de sobre no corresponde a la clave de control');
  }
}

function unsignedEnvelopeXdr(tx: Transaction): string {
  const envelope = tx.toEnvelope();
  if (envelope.switch().name !== 'envelopeTypeTx') throw new SponsorError('INVALID_SIGNED_XDR', 'sobre distinto de v1');
  const clean = new xdr.TransactionV1Envelope({ tx: envelope.v1().tx(), signatures: [] });
  return xdr.TransactionEnvelope.envelopeTypeTx(clean).toXDR('base64');
}

export function computeFeeBumpBase(tx: Transaction): bigint {
  const ext = tx.toEnvelope().v1().tx().ext();
  const resourceFee = ext.switch() === 1 ? BigInt(ext.sorobanData().resourceFee().toString()) : 0n;
  const inclusion = BigInt(tx.fee) - resourceFee;
  const ops = BigInt(Math.max(1, tx.operations.length));
  const ceil = inclusion > 0n ? (inclusion + ops - 1n) / ops : 0n;
  const base = ceil > MIN_FEE_BUMP_BASE_STROOPS ? ceil : MIN_FEE_BUMP_BASE_STROOPS;
  if (base > MAX_FEE_BUMP_BASE_STROOPS) throw new SponsorError('FEE_BASE_TOO_HIGH', `base ${base} supera ${MAX_FEE_BUMP_BASE_STROOPS}`);
  return base;
}

function wrapFeeBump(tx: Transaction, base: bigint, sponsorKey: Keypair): string {
  const feeBump = TransactionBuilder.buildFeeBumpTransaction(sponsorKey.publicKey(), base.toString(), tx, Networks.TESTNET);
  feeBump.sign(sponsorKey);
  return feeBump.toXDR();
}

async function submitAndConfirm(feeBumpXdr: string, innerHash: string, deps: SponsorDeps): Promise<{ hash: string; status: TxStatus }> {
  try {
    const sent = await deps.sendToRpc(feeBumpXdr);
    if (sent.status === 'ERROR') return { hash: innerHash, status: 'FAILED' };
    if (sent.status !== 'PENDING' && sent.status !== 'DUPLICATE') return { hash: innerHash, status: 'UNKNOWN' };
    return { hash: innerHash, status: await deps.pollTransaction(innerHash) };
  } catch {
    return { hash: innerHash, status: 'UNKNOWN' };
  }
}

function assertNonVoidAddressAuth(tx: Transaction): void {
  const op = tx.operations[0];
  if (!op || op.type !== 'invokeHostFunction') return;
  for (const entry of op.auth ?? []) {
    const cred = entry.credentials();
    if (cred.switch().name === 'sorobanCredentialsAddress' && cred.address().signature().switch().name === 'scvVoid') {
      throw new SponsorError('XDR_REJECTED', 'V6: autorización con credencial de dirección sin firma');
    }
  }
}

export async function sponsorAndSubmit(req: SponsorRequest, deps: SponsorDeps): Promise<{ hash: string; status: TxStatus }> {
  const innerTx = parseInnerTransaction(req.signedXdr);
  const expected = await deps.loadExpected(req);
  verifySingleControlSignature(innerTx, expected.controlPubkey);
  assertNonVoidAddressAuth(innerTx);
  const check = checkTransaction(unsignedEnvelopeXdr(innerTx), expected, await deps.readChain(expected));
  if (!check.ok) throw new SponsorError('XDR_REJECTED', `${check.layer}: ${check.detail}`);
  const base = computeFeeBumpBase(innerTx);
  const innerHash = innerTx.hash().toString('hex');
  return submitAndConfirm(wrapFeeBump(innerTx, base, deps.sponsorKey), innerHash, deps);
}
