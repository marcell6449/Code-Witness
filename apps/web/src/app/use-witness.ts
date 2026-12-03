'use client';
// Lectura periódica de /api/witness y /api/demo. Una respuesta vieja no pisa a una más nueva.
import { useCallback, useEffect, useRef, useState } from 'react';
import { errorText } from '../lib/operations.ts';
import type { UiApi } from '../lib/ui-api.ts';
import { initialWitness, nextWitness } from '../lib/witness-state.ts';

const POLL_MS = 15_000;

export function useWitness(api: UiApi, escrowId: string) {
  const [witness, setWitness] = useState(initialWitness);
  const [demoMode, setDemoMode] = useState<boolean | null>(null);
  const sent = useRef(0);
  const applied = useRef(0);
  const refresh = useCallback(async () => {
    const mine = ++sent.current;
    const read = api.witness(escrowId).then((view) => ({ view }), (error: unknown) => ({ error: errorText(error) }));
    const [event, demo] = await Promise.all([read, api.demoMode().catch(() => null)]);
    if (mine < applied.current) return;
    applied.current = mine;
    setWitness((previous) => nextWitness(previous, event));
    setDemoMode(demo);
  }, [api, escrowId]);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [refresh]);
  return { witness, demoMode, refresh };
}
