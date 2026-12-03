// Acciones de tesorería con Cavos (CLAUDE.md §6, §8 y §9). REVISIÓN HUMANA: firmas y pagos.
// Cada firma pasa por xdr-guard con valores de NEXT_PUBLIC_* y del RPC del navegador, se muestra decodificada (V9)
// y solo se firma tras "Confirmar"; después V10 y envío inmediato (la firma caduca en ~180 s).
import type { MilestoneRef } from '@code-witness/contracts';
import { callApi, type Submitted } from './api-client.ts';
import { createChainReader } from './chain-reader.ts';
import type { WebConfig } from './config.ts';
import type { EscrowConfig } from './escrow-config.ts';
import { buildExpected, type Action } from './expected.ts';
import { prepareHuman, sendHuman, type HumanDeps, type HumanReview, type HumanSigner } from './human-flow.ts';
import { skillPolicyMessage } from './message-review.ts';
import { prepare, send, type Review } from './sign-flow.ts';
import { createUiApi } from './ui-api.ts';

export interface CavosStellar extends HumanSigner { address: string; controlAddress: string | undefined }
export type Pending = { kind: 'tx'; review: Review } | { kind: 'human'; review: HumanReview };
export interface SigningContext { wallet: CavosStellar; web: WebConfig; cfg: EscrowConfig; deps: HumanDeps }
export interface Prepared { pending: Pending; message: string }

const base64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));

function treasuryOf(wallet: CavosStellar) {
  if (wallet.controlAddress === undefined) throw new Error('Cavos no expone la clave de control: desbloquea la wallet');
  return { account: wallet.address, controlPubkey: wallet.controlAddress };
}

async function expectedFor(action: Action, { wallet, cfg, web }: SigningContext) {
  const reader = createChainReader(cfg.rpcUrl);
  const [escrow, latestLedger] = await Promise.all([reader.readEscrow(cfg.escrowId, wallet.address), reader.latestLedger()]);
  return { escrow, expected: buildExpected(action, { escrow, cfg, treasury: treasuryOf(wallet), latestLedger, horizonUrl: web.horizonUrl }) };
}

export async function registerSkill({ wallet, cfg, deps }: SigningContext): Promise<string> {
  const signedPayload = skillPolicyMessage(cfg.escrowId, cfg.skillPolicyHash, new Date());
  const sig = await wallet.signMessage(signedPayload);
  const body = { escrowId: cfg.escrowId, treasuryAccount: wallet.address, controlPubkey: sig.publicKey, signedPayload, signature: base64(sig.signature) };
  await callApi(deps.apiDeps, 'POST', '/api/escrows/register-skill', body);
  return 'política activa registrada';
}

export async function reviewFund(c: SigningContext): Promise<Prepared> {
  const { expected } = await expectedFor({ action: 'fund' }, c);
  return { pending: { kind: 'tx', review: await prepare(expected, c.deps) }, message: 'V1-V8 OK; revisa y confirma' };
}

export async function reviewCoApproval(c: SigningContext, milestoneIndex: number): Promise<Prepared> {
  const { escrow, expected } = await expectedFor({ action: 'approve', milestoneIndex }, c);
  if (expected.action !== 'approve') throw new Error('se esperaba approve');
  const ctx = { escrowId: c.cfg.escrowId, milestoneIndex, skillPolicyHash: c.cfg.skillPolicyHash, escrow, now: new Date() };
  return { pending: { kind: 'human', review: await prepareHuman(expected, ctx, c.deps) }, message: 'recibo y XDR revisados; confirma' };
}

/** Solo SUCCESS cuenta como hecho: FAILED o UNKNOWN se informan como fallo. */
export function sentText({ status, hash }: Submitted): string {
  if (status === 'SUCCESS') return `${status} ${hash}`;
  throw new Error(status === 'FAILED' ? `la transacción falló (${hash})` : `resultado desconocido (${hash}): compruébalo antes de reintentar`);
}

export async function confirmPending(current: Pending, c: SigningContext): Promise<string> {
  return sentText(current.kind === 'tx'
    ? await send(current.review, true, (xdr) => c.wallet.signXdr(xdr), c.deps)
    : await sendHuman(current.review, true, c.wallet, c.deps));
}

export async function openDispute(deps: HumanDeps, ref: MilestoneRef): Promise<string> {
  const { hash, reason } = await createUiApi(deps.apiDeps).dispute(ref);
  return `disputa abierta, tx ${hash} (motivo ${reason})`;
}

export const shownFields = (pending: Pending): Record<string, string> =>
  (pending.kind === 'tx' ? pending.review.shown : { ...pending.review.approve.shown, recibo: 'human_approval (signMessage)' });
