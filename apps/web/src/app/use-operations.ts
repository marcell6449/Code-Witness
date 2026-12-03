'use client';
// Un solo candado para toda la página: corridas, ataques, firmas y disputa no se solapan.
import { useCallback, useMemo, useState } from 'react';
import { createOperationLock } from '../lib/operation-lock.ts';
import { runOperation, type Notice } from '../lib/operations.ts';

export interface Operations {
  busy: string | null;
  notice: Notice | null;
  run(label: string, task: () => Promise<string>): Promise<boolean>;
  report(notice: Notice): void;
}

export function useOperations(refresh: () => Promise<void>): Operations {
  const lock = useMemo(createOperationLock, []);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const run = useCallback((label: string, task: () => Promise<string>) => {
    const hooks = { started: (name: string) => { setBusy(name); setNotice(null); }, finished: setNotice, refresh, released: () => setBusy(null) };
    return runOperation(lock, hooks, label, task);
  }, [lock, refresh]);
  return { busy, notice, run, report: setNotice };
}
