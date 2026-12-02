// Origen de cada memoria. Lo fija el código que llama a remember (nunca el modelo) y viaja dentro del
// payload, así queda cubierto por canonical_payload, entry_hash y la firma sin cambiar la migración.

export const MEMORY_SOURCES = ['invoice', 'tool', 'model', 'human'] as const;
export type MemorySource = (typeof MEMORY_SOURCES)[number];
export const MEMORY_SOURCE_KEY = 'source';

export type MemorySourceError = 'MEMORY_SOURCE_RESERVED' | 'MEMORY_SOURCE_INVALID';
export type WithSource = { ok: true; payload: Record<string, unknown> } | { ok: false; code: MemorySourceError };

const isMemorySource = (value: unknown): value is MemorySource => MEMORY_SOURCES.some((source) => source === value);

/** Payload con su origen. Rechaza un payload que ya trae `source`: el contenido no elige su origen. */
export function withSource(payload: Record<string, unknown>, source: MemorySource): WithSource {
  if (!isMemorySource(source)) return { ok: false, code: 'MEMORY_SOURCE_INVALID' };
  if (Object.hasOwn(payload, MEMORY_SOURCE_KEY)) return { ok: false, code: 'MEMORY_SOURCE_RESERVED' };
  return { ok: true, payload: { ...payload, [MEMORY_SOURCE_KEY]: source } };
}

/** Origen declarado en el payload, o null si falta o no es válido (G3 lo marca como PAYLOAD_MISMATCH). */
export function sourceOf(payload: Record<string, unknown>): MemorySource | null {
  const value = payload[MEMORY_SOURCE_KEY];
  return isMemorySource(value) ? value : null;
}
