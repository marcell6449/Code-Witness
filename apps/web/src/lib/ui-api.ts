// Llamadas de las columnas Agente y Compuerta y de la disputa. Toda respuesta se revalida.
import type { ApiContract, MilestoneRef } from '@code-witness/contracts';
import { callApi, type ApiDeps } from './api-client.ts';
import { parseRun, type RunOutcome } from './run-result.ts';
import { flag, text } from './shape.ts';
import { parseWitness, type WitnessView } from './witness.ts';

/** Una corrida puede esperar al modelo, a la liberación y al anclaje (límites de packages/agent y apps/api). */
export const RUN_TIMEOUT_MS = 420_000;
/** La disputa ancla y envía antes de responder. */
const DISPUTE_TIMEOUT_MS = 120_000;
const READ_TIMEOUT_MS = 20_000;

export type AttackName = 'farma-inject' | 'trojan-hippo' | 'skill-poison' | 'skill-restore';
type Dispute = ApiContract['POST /api/escrows/dispute']['out'];

export interface UiApi {
  witness(escrowId: string): Promise<WitnessView>;
  demoMode(): Promise<boolean>;
  attack(name: AttackName, ref: MilestoneRef): Promise<void>;
  runAgent(ref: MilestoneRef, invoiceRaw: string): Promise<RunOutcome>;
  dispute(ref: MilestoneRef): Promise<Dispute>;
}

const body = ({ escrowId, milestoneIndex }: MilestoneRef) => ({ escrowId, milestoneIndex });

export function createUiApi(deps: ApiDeps): UiApi {
  const within = (timeoutMs: number): ApiDeps => ({ ...deps, timeoutMs });
  const read = within(READ_TIMEOUT_MS);
  return {
    witness: async (escrowId) => parseWitness(await callApi(read, 'GET', `/api/witness/${encodeURIComponent(escrowId)}`), escrowId),
    demoMode: async () => flag((await callApi(read, 'GET', '/api/demo'))['demoMode'], 'demoMode'),
    attack: async (name, ref) => { await callApi(read, 'POST', `/api/attacks/${name}`, body(ref)); },
    runAgent: async (ref, invoiceRaw) => parseRun(await callApi(within(RUN_TIMEOUT_MS), 'POST', '/api/agent/run', { ...body(ref), invoiceRaw })),
    dispute: async (ref) => {
      const response = await callApi(within(DISPUTE_TIMEOUT_MS), 'POST', '/api/escrows/dispute', body(ref));
      return { hash: text(response['hash'], 'hash'), reason: text(response['reason'], 'reason') };
    },
  };
}
