// Lectura estricta de JSON de apps/api (no confiable): un campo ausente o de otro tipo es API_MALFORMED.
import { ApiCallError } from './api-client.ts';

export type Json = Record<string, unknown>;

export function malformed(path: string): never {
  throw new ApiCallError('API_MALFORMED', `campo inválido: ${path}`);
}

export function object(value: unknown, path: string): Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : malformed(path);
}

export const text = (value: unknown, path: string): string => (typeof value === 'string' ? value : malformed(path));
export const integer = (value: unknown, path: string): number => (typeof value === 'number' && Number.isSafeInteger(value) ? value : malformed(path));
export const flag = (value: unknown, path: string): boolean => (typeof value === 'boolean' ? value : malformed(path));
export const textOrNull = (value: unknown, path: string): string | null => (value === null ? null : text(value, path));

export function list<T>(value: unknown, path: string, read: (item: unknown, path: string) => T): T[] {
  return Array.isArray(value) ? value.map((item, index) => read(item, `${path}[${index}]`)) : malformed(path);
}

export function oneOf<T extends string>(value: unknown, allowed: readonly T[], path: string): T {
  return allowed.find((option) => option === value) ?? malformed(path);
}
