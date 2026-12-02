// Capas V1 (sobre) y V2 (cabecera) de CLAUDE.md §8. Topes fijados con XDR reales de Trustless Work
// (2 dic): inclusión 100 stroops, recursos de fund 275 550 stroops, maxTime ≈ 300 s.
import type { Transaction, xdr } from '@stellar/stellar-sdk';
import { ensure } from './xdr-call.ts';

export const MAX_LIFETIME_SECONDS = 300;
/** Margen por desfase entre el reloj del navegador y el del servidor que construye el XDR. */
export const CLOCK_SKEW_SECONDS = 30;
export const MAX_INCLUSION_FEE_STROOPS = 10_000n;
export const MAX_RESOURCE_FEE_STROOPS = 2_000_000n;
const SOROBAN_EXT = 1;

export interface HeaderRules {
  source: string;
  nowSeconds: number;
  /** Secuencia exacta exigida (la de Horizon + 1). Se omite solo donde no la conoce quien firma. */
  sequence?: bigint;
}

function envelopeBody(tx: Transaction): xdr.Transaction {
  const envelope = tx.toEnvelope();
  ensure(envelope.switch().name === 'envelopeTypeTx', 'V1', `tipo de sobre no admitido: ${envelope.switch().name}`);
  ensure(envelope.v1().signatures().length === 0, 'V1', 'el sobre ya trae firmas');
  return envelope.v1().tx();
}

function checkLifetime(body: xdr.Transaction, nowSeconds: number): void {
  const condition = body.cond();
  ensure(condition.switch().name === 'precondTime', 'V2', 'solo se admite una ventana de tiempo como precondición');
  const bounds = condition.timeBounds();
  const maxTime = BigInt(bounds.maxTime().toString());
  const now = BigInt(nowSeconds);
  ensure(BigInt(bounds.minTime().toString()) === 0n, 'V2', 'no se admite minTime');
  ensure(maxTime > now, 'V2', 'maxTime ausente o vencido');
  ensure(maxTime <= now + BigInt(MAX_LIFETIME_SECONDS + CLOCK_SKEW_SECONDS), 'V2', 'maxTime demasiado lejano');
}

function checkFees(body: xdr.Transaction): void {
  const extension = body.ext();
  ensure(extension.switch() === SOROBAN_EXT, 'V2', 'falta sorobanData');
  const resourceFee = BigInt(extension.sorobanData().resourceFee().toString());
  const fee = BigInt(body.fee());
  ensure(resourceFee >= 0n && resourceFee <= MAX_RESOURCE_FEE_STROOPS, 'V2', 'resourceFee sobre el tope');
  ensure(fee >= resourceFee && fee - resourceFee <= MAX_INCLUSION_FEE_STROOPS, 'V2', 'comisión de inclusión sobre el tope');
}

export function checkHeader(tx: Transaction, rules: HeaderRules): void {
  const body = envelopeBody(tx);
  ensure(tx.source === rules.source, 'V2', 'el origen no es la cuenta esperada');
  if (rules.sequence !== undefined) {
    ensure(BigInt(tx.sequence) === rules.sequence, 'V2', `secuencia ${tx.sequence}, se esperaba ${rules.sequence}`);
  }
  ensure(body.memo().switch().name === 'memoNone', 'V2', 'no se admite memo');
  checkLifetime(body, rules.nowSeconds);
  checkFees(body);
}
