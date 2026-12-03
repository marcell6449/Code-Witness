// Una operación de la página: candado, resultado visible y relectura antes de permitir la siguiente.
import { ApiCallError } from './api-client.ts';
import type { OperationLock } from './operation-lock.ts';

export interface Notice { ok: boolean; text: string }
export interface OperationHooks { started(label: string): void; finished(notice: Notice): void; refresh(): Promise<void>; released(): void }

export const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function failureText(label: string, error: unknown): string {
  const unknown = error instanceof ApiCallError && error.code === 'API_UNREACHABLE';
  return `${label}: ${errorText(error)}${unknown ? ' — no se sabe si se ejecutó: revisa el estado antes de reintentar' : ''}`;
}

async function noticeOf(label: string, task: () => Promise<string>): Promise<Notice> {
  try {
    return { ok: true, text: `${label}: ${await task()}` };
  } catch (error) {
    return { ok: false, text: failureText(label, error) };
  }
}

/** false si ya había otra operación en curso (no se ejecuta nada). `refresh` no debe lanzar. */
export async function runOperation(lock: OperationLock, hooks: OperationHooks, label: string, task: () => Promise<string>): Promise<boolean> {
  const release = lock.acquire();
  if (release === null) return false;
  hooks.started(label);
  try {
    hooks.finished(await noticeOf(label, task));
    await hooks.refresh();
  } finally {
    release();
    hooks.released();
  }
  return true;
}
