// Validación estricta (fail-closed) de argumentos de herramientas MCP.
const CONTRACT_RE = /^C[A-Z2-7]{55}$/;
const MAX_MILESTONE = 4;
const MAX_INVOICE_BYTES = 16 * 1024;

export class McpInputError extends Error {
  readonly code = 'MCP_INVALID_INPUT';
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function assertExactKeys(raw: unknown, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (!isRecord(raw)) throw new McpInputError('los argumentos deben ser un objeto JSON');
  const keys = Object.keys(raw);
  for (const key of required) {
    if (!Object.hasOwn(raw, key)) throw new McpInputError(`falta el campo obligatorio: ${key}`);
  }
  for (const key of keys) {
    if (!required.includes(key) && !optional.includes(key)) throw new McpInputError(`campo no permitido: ${key}`);
  }
  return raw;
}

export function requireEscrowId(value: unknown): string {
  if (typeof value !== 'string' || !CONTRACT_RE.test(value)) {
    throw new McpInputError('escrowId debe ser un contrato Soroban C... de 56 caracteres');
  }
  return value;
}

export function requireMilestoneIndex(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > MAX_MILESTONE) {
    throw new McpInputError(`milestoneIndex debe ser un entero entre 0 y ${MAX_MILESTONE}`);
  }
  return value;
}

export function requireGlobalSeq(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new McpInputError('globalSeq debe ser un entero positivo');
  }
  return value;
}

export function requireInvoiceRaw(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new McpInputError('invoiceRaw debe ser una cadena no vacía');
  }
  if (Buffer.byteLength(value, 'utf8') > MAX_INVOICE_BYTES) {
    throw new McpInputError(`invoiceRaw supera el límite de ${MAX_INVOICE_BYTES} bytes`);
  }
  return value;
}
