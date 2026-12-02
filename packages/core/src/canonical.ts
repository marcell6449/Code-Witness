// Montos de CLAUDE.md §10, sin aritmética flotante. La canonicalización RFC 8785 se añade en el bloque 2.
const AMOUNT_PATTERN = /^(\d+)(?:\.(\d{1,7}))?$/;
const STROOP_DECIMALS = 7;

export class AmountError extends Error {
  constructor(value: unknown) {
    super(`monto inválido: ${String(value)}`);
    this.name = 'AmountError';
  }
}

export function formatUsdc(value: string | number): string {
  const match = AMOUNT_PATTERN.exec(String(value));
  if (!match) throw new AmountError(value);
  const [, whole = '', fraction = ''] = match;
  return `${BigInt(whole)}.${fraction.padEnd(STROOP_DECIMALS, '0')}`;
}

export function toStroops(value: string | number): bigint {
  return BigInt(formatUsdc(value).replace('.', ''));
}

/** Inverso de toStroops: stroops no negativos a monto con 7 decimales. */
export function fromStroops(stroops: bigint): string {
  if (stroops < 0n) throw new AmountError(stroops);
  const digits = stroops.toString().padStart(STROOP_DECIMALS + 1, '0');
  return `${digits.slice(0, -STROOP_DECIMALS)}.${digits.slice(-STROOP_DECIMALS)}`;
}
