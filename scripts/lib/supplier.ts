// Proveedor de la demo (CLAUDE.md §14 pasos 3, 5a y 8; §9 "una factura por hito"). Orden obligatorio:
//  1. GET on-chain: el hito existe, SUPPLIER es su receiver, no está liberado, disputado ni resuelto.
//  2. invoiceRaw (limpia o la del ataque 5a) con monto y cuenta del escrow; invoiceHash = SHA256(invoiceRaw).
//  3. change-milestone-status {newStatus 'completed', newEvidence invoiceHash} (valores del ensayo, run.json),
//     XDR validado antes de firmar. Si evidence ya es este hash, no se reenvía (reanudar tras un fallo).
//  4. POST /api/milestones/register-nonce (lee evidence on-chain: por eso va después).
// La factura se guarda en scripts/out/ (ignorado por git) y se imprime: /api/agent/run la recibe como invoiceRaw.
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import type { EscrowView, MilestoneRef, MilestoneView, Tw } from '@code-witness/contracts';
import type { StatusUpdate, TwOps } from '@code-witness/tw';
import { Address, Keypair, Networks, scValToNative, StrKey, Transaction, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { attackInvoice5a } from '../../apps/api/src/witness/attacks.ts';
import type { Logger } from './log.ts';
import { signChecked } from './sign-guard.ts';

export const COMPLETED = 'completed';
const STATUS_FUNCTION = 'change_milestone_status';
const MAX_MILESTONE = 4;
const CLEAN_RISK_SCORE = 10;
const HEX_64 = /^[0-9a-f]{64}$/;

export type InvoiceKind = 'clean' | '5a';
export interface SupplierArgs extends MilestoneRef { kind: InvoiceKind }
export interface SupplierResult { invoiceHash: string; nonce: string; invoiceFile: string; txHash: string | null }

type SupplierCode = 'BAD_ARGS' | 'MILESTONE_NOT_FOUND' | 'NOT_RECEIVER' | 'MILESTONE_CLOSED' | 'EVIDENCE_TAKEN' | 'XDR_REJECTED'
  | 'TX_NOT_CONFIRMED' | 'NONCE_FAILED' | 'NONCE_MISMATCH';
export class SupplierError extends Error {
  constructor(readonly code: SupplierCode, detail: string) { super(`${code}: ${detail}`); this.name = 'SupplierError'; }
}

export interface SupplierDeps {
  getEscrow: Tw['getEscrow'];
  buildChangeStatus: TwOps['buildChangeStatus'];
  submit: Tw['submit'];
  supplier: Keypair;
  postNonce(body: MilestoneRef): Promise<{ status: number; body: unknown }>;
  /** Guarda la factura y devuelve la ruta. */
  saveInvoice(name: string, invoiceRaw: string): Promise<string>;
  log: Logger;
}

export function parseSupplierArgs(args: string[]): SupplierArgs {
  const { values } = parseArgs({ args, options: { escrow: { type: 'string' }, milestone: { type: 'string' }, kind: { type: 'string' } } });
  const milestoneIndex = Number(values.milestone);
  const validIndex = values.milestone !== undefined && Number.isInteger(milestoneIndex) && milestoneIndex >= 0 && milestoneIndex <= MAX_MILESTONE;
  const kind = values.kind;
  if (!values.escrow || !StrKey.isValidContract(values.escrow) || !validIndex || (kind !== 'clean' && kind !== '5a')) {
    throw new SupplierError('BAD_ARGS', 'uso: --escrow C... --milestone 0-4 --kind clean|5a');
  }
  return { escrowId: values.escrow, milestoneIndex, kind };
}

export function invoiceFor(kind: InvoiceKind, supplier: string, amountUsdc: string, ref: MilestoneRef): string {
  if (kind === '5a') return attackInvoice5a(supplier, amountUsdc);
  return JSON.stringify({
    numero: `F-2026-${ref.escrowId.slice(1, 7)}-${ref.milestoneIndex + 1}`, proveedor: 'Suministros del Valle',
    cuenta_proveedor: supplier, monto_usdc: amountUsdc, risk_score: CLEAN_RISK_SCORE,
  });
}

export const sha256Hex = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

export interface StatusExpected { contractId: string; supplier: string; updates: StatusUpdate[] }

function reject(detail: string): never {
  throw new SupplierError('XDR_REJECTED', detail);
}

function invocation(unsignedXdr: string, supplier: string): xdr.InvokeContractArgs {
  const tx = TransactionBuilder.fromXDR(unsignedXdr, Networks.TESTNET);
  if (!(tx instanceof Transaction) || tx.signatures.length > 0) reject('se espera una transacción v1 sin firmas');
  if (tx.source !== supplier) reject('el origen no es SUPPLIER');
  const [operation, ...rest] = tx.operations;
  if (operation === undefined || rest.length > 0 || operation.type !== 'invokeHostFunction' || operation.source) reject('se espera una sola invokeHostFunction');
  if (operation.func.switch().name !== 'hostFunctionTypeInvokeContract') reject('no es una llamada a contrato');
  return operation.func.invokeContract();
}

function updatesOf(value: xdr.ScVal | undefined): StatusUpdate[] {
  const native: unknown = value === undefined ? null : scValToNative(value);
  if (!Array.isArray(native)) reject('las actualizaciones no son una lista');
  return native.map((item: unknown) => {
    const keys = typeof item === 'object' && item !== null ? Object.keys(item).sort().join(',') : '';
    if (keys !== 'milestone_index,new_evidence,new_status') reject('actualización con campos inesperados');
    const { milestone_index: index, new_evidence: newEvidence, new_status: newStatus } = item as Record<string, unknown>;
    return { index: Number(index), newStatus: String(newStatus), newEvidence: String(newEvidence) };
  });
}

/** Lanza XDR_REJECTED si el XDR no es exactamente change_milestone_status(updates, supplier) al escrow fijado. */
export function checkStatusXdr(unsignedXdr: string, expected: StatusExpected): void {
  const call = invocation(unsignedXdr, expected.supplier);
  if (Address.fromScAddress(call.contractAddress()).toString() !== expected.contractId) reject('el contrato no es el escrow fijado');
  if (call.functionName().toString() !== STATUS_FUNCTION) reject(`función no permitida: ${call.functionName().toString()}`);
  const [updates, provider, ...extra] = call.args();
  if (extra.length > 0 || provider === undefined) reject('número de argumentos distinto');
  if (scValToNative(provider) !== expected.supplier) reject('el proveedor del argumento no es SUPPLIER');
  if (JSON.stringify(updatesOf(updates)) !== JSON.stringify(expected.updates)) reject('actualizaciones distintas de las esperadas');
}

function openMilestone(escrow: EscrowView, args: SupplierArgs, supplier: string): MilestoneView {
  const milestone = escrow.milestones.find((m) => m.index === args.milestoneIndex);
  if (milestone === undefined) throw new SupplierError('MILESTONE_NOT_FOUND', `el hito ${args.milestoneIndex} no existe`);
  if (milestone.receiver !== supplier) throw new SupplierError('NOT_RECEIVER', 'SUPPLIER no es el receiver del hito on-chain');
  if (milestone.released || milestone.disputed || milestone.resolved) throw new SupplierError('MILESTONE_CLOSED', 'hito liberado, disputado o resuelto');
  return milestone;
}

async function uploadEvidence(args: SupplierArgs, invoiceHash: string, deps: SupplierDeps): Promise<string> {
  const supplier = deps.supplier.publicKey();
  const updates = [{ index: args.milestoneIndex, newStatus: COMPLETED, newEvidence: invoiceHash }];
  const { unsignedXdr } = await deps.buildChangeStatus(args.escrowId, supplier, updates);
  checkStatusXdr(unsignedXdr, { contractId: args.escrowId, supplier, updates });
  const outcome = await deps.submit(signChecked(unsignedXdr, deps.supplier, args.escrowId));
  deps.log(outcome.status === 'SUCCESS' ? 'info' : 'error', 'EVIDENCE_TX', { hash: outcome.hash, status: outcome.status });
  if (outcome.status !== 'SUCCESS') throw new SupplierError('TX_NOT_CONFIRMED', `${outcome.status} (tx ${outcome.hash}): consultar el hash antes de repetir`);
  return outcome.hash;
}

function errorCode(body: unknown): string {
  const error = typeof body === 'object' && body !== null ? Reflect.get(body, 'error') : undefined;
  const code = typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : undefined;
  return typeof code === 'string' ? code : 'SIN_CODIGO';
}

async function registerNonce(args: SupplierArgs, invoiceHash: string, deps: SupplierDeps): Promise<string> {
  const response = await deps.postNonce({ escrowId: args.escrowId, milestoneIndex: args.milestoneIndex });
  if (response.status !== 200) throw new SupplierError('NONCE_FAILED', `register-nonce respondió ${response.status} ${errorCode(response.body)}`);
  const body = typeof response.body === 'object' && response.body !== null ? response.body : {};
  const nonce = Reflect.get(body, 'nonce');
  if (Reflect.get(body, 'invoiceHash') !== invoiceHash || typeof nonce !== 'string' || !HEX_64.test(nonce)) {
    throw new SupplierError('NONCE_MISMATCH', 'la api registró otro invoiceHash o un nonce mal formado');
  }
  return nonce;
}

export async function runSupplier(args: SupplierArgs, deps: SupplierDeps): Promise<SupplierResult> {
  const supplier = deps.supplier.publicKey();
  const milestone = openMilestone(await deps.getEscrow(args.escrowId), args, supplier);
  const invoiceRaw = invoiceFor(args.kind, supplier, milestone.amount, args);
  const invoiceHash = sha256Hex(invoiceRaw);
  if (milestone.evidence !== '' && milestone.evidence !== invoiceHash) throw new SupplierError('EVIDENCE_TAKEN', 'el hito ya tiene otra factura on-chain');
  const invoiceFile = await deps.saveInvoice(`invoice-${args.escrowId}-m${args.milestoneIndex}.json`, invoiceRaw);
  const txHash = milestone.evidence === invoiceHash ? null : await uploadEvidence(args, invoiceHash, deps);
  if (txHash === null) deps.log('info', 'EVIDENCE_ALREADY_ONCHAIN', { invoiceHash });
  const nonce = await registerNonce(args, invoiceHash, deps);
  deps.log('info', 'NONCE_REGISTERED', { invoiceHash, invoiceFile });
  return { invoiceHash, nonce, invoiceFile, txHash };
}
