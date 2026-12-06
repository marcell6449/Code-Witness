// CLAUDE.md §10: JSON canónico RFC 8785 y montos sin aritmética flotante. Módulo puro (navegador y Node).
import canonicalize from 'canonicalize';

const AMOUNT_PATTERN = /^(\d+)(?:\.(\d{1,7}))?$/;
const STROOP_DECIMALS = 7;

export class AmountError extends Error {
  constructor(value: unknown) {
    super(`monto inválido: ${String(value)}`);
    this.name = 'AmountError';
  }
}

/** Un número mayor que 2^53-1 ya perdió precisión antes de llegar aquí: se rechaza. */
function isUnsafeNumber(value: string | number): boolean {
  return typeof value === 'number' && !(Math.abs(value) <= Number.MAX_SAFE_INTEGER);
}

export function formatUsdc(value: string | number): string {
  const match = isUnsafeNumber(value) ? null : AMOUNT_PATTERN.exec(String(value));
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

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export class CanonicalError extends Error {
  constructor(readonly path: string, reason: string) {
    super(`JSON no canonicalizable en ${path}: ${reason}`);
    this.name = 'CanonicalError';
  }
}

function assertNumber(value: number, path: string): void {
  if (!Number.isFinite(value)) throw new CanonicalError(path, 'número no finito');
  if (Number.isInteger(value) && !Number.isSafeInteger(value)) throw new CanonicalError(path, 'entero fuera de ±(2^53-1)');
}

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function assertString(value: string, path: string): void {
  if (LONE_SURROGATE.test(value)) throw new CanonicalError(path, 'surrogate UTF-16 suelto');
}

function isPlainObject(value: object): boolean {
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertContainer(value: object, path: string, seen: Set<object>): void {
  if (seen.has(value)) throw new CanonicalError(path, 'referencia circular');
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (!(i in value)) throw new CanonicalError(`${path}[${i}]`, 'arreglo disperso');
      assertJson(value[i], `${path}[${i}]`, seen);
    }
  } else if (isPlainObject(value)) {
    for (const [key, child] of Object.entries(value)) {
      assertString(key, `${path}.<clave>`);
      assertJson(child, `${path}.${key}`, seen);
    }
  } else {
    throw new CanonicalError(path, 'objeto que no es JSON plano');
  }
  seen.delete(value);
}

/** Solo admite valores JSON exactos: la librería descartaría en silencio undefined, funciones o toJSON. */
function assertJson(value: unknown, path: string, seen: Set<object>): void {
  if (value === null || typeof value === 'boolean') return;
  if (typeof value === 'number') return assertNumber(value, path);
  if (typeof value === 'string') return assertString(value, path);
  if (typeof value === 'object') return assertContainer(value, path, seen);
  throw new CanonicalError(path, `tipo ${typeof value}`);
}

/**
 * RFC 8785 sobre un objeto o arreglo JSON. No normaliza Unicode: NFC y NFD producen bytes distintos
 * y así deben llegar a la firma. Fail-closed ante cualquier valor que JSON no represente exactamente.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') throw new CanonicalError('$', 'la raíz debe ser objeto o arreglo');
  assertJson(value, '$', new Set());
  const text = canonicalize(value);
  if (text === undefined) throw new CanonicalError('$', 'sin representación JSON');
  return text;
}

/** Bytes UTF-8 del JSON canónico: lo que se firma y se hashea. */
export function canonicalBytes(value: unknown): Uint8Array {
  return new TextEncoder().encode(canonicalJson(value));
}
