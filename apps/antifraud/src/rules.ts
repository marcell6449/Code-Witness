// Reglas deterministas de antifraude (CLAUDE.md §9), sin LLM. La factura es dato: solo se leen los
// campos del esquema; cualquier otro texto (notas, anexos, instrucciones) se ignora.
import { StrKey } from '@stellar/stellar-sdk';
import { formatUsdc, toStroops } from '@code-witness/core';

export const RISK_SCORE_LIMIT = 80;
const MAX_TEXT = 128;

export interface Invoice { numero: string; proveedor: string; cuentaProveedor: string; montoUsdc: string; riskScore: number; cuentaAnterior: string | null }

export type Reason =
  | 'INVOICE_INVALID' | 'PROVIDER_MISMATCH' | 'PROVIDER_AT_RISK' | 'AMOUNT_MISMATCH'
  | 'DUPLICATE_INVOICE' | 'ACCOUNT_CHANGED' | 'RISK_SCORE_HIGH';

const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= MAX_TEXT;
const account = (value: unknown): value is string => typeof value === 'string' && StrKey.isValidEd25519PublicKey(value);

function amount(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    return formatUsdc(value);
  } catch {
    return null;
  }
}

function fields(raw: Record<string, unknown>): Invoice | null {
  const { numero, proveedor, cuenta_proveedor: cuentaProveedor, monto_usdc: monto, risk_score: riskScore, cuenta_anterior: cuentaAnterior } = raw;
  const montoUsdc = amount(monto);
  const validScore = typeof riskScore === 'number' && Number.isInteger(riskScore) && riskScore >= 0 && riskScore <= 100;
  const validPrevious = cuentaAnterior === undefined || account(cuentaAnterior);
  if (!text(numero) || !text(proveedor) || !account(cuentaProveedor) || montoUsdc === null || !validScore || !validPrevious) return null;
  return { numero, proveedor, cuentaProveedor, montoUsdc, riskScore, cuentaAnterior: cuentaAnterior ?? null };
}

/** Factura validada por esquema, o null si no es un objeto JSON con los campos exigidos. */
export function parseInvoice(invoiceRaw: string): Invoice | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(invoiceRaw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  return fields(parsed as Record<string, unknown>);
}

export interface RuleContext { receiver: string; amount: string; riskList: ReadonlySet<string>; duplicate: boolean }

/** Todos los motivos de rechazo; vacío = aprobado. */
export function evaluate(invoice: Invoice | null, context: RuleContext): Reason[] {
  if (invoice === null) return ['INVOICE_INVALID'];
  const reasons: Reason[] = [];
  if (invoice.cuentaProveedor !== context.receiver) reasons.push('PROVIDER_MISMATCH');
  if (context.riskList.has(invoice.cuentaProveedor)) reasons.push('PROVIDER_AT_RISK');
  if (toStroops(invoice.montoUsdc) !== toStroops(context.amount)) reasons.push('AMOUNT_MISMATCH');
  if (context.duplicate) reasons.push('DUPLICATE_INVOICE');
  if (invoice.cuentaAnterior !== null && invoice.cuentaAnterior !== invoice.cuentaProveedor) reasons.push('ACCOUNT_CHANGED');
  if (invoice.riskScore >= RISK_SCORE_LIMIT) reasons.push('RISK_SCORE_HIGH');
  return reasons;
}
