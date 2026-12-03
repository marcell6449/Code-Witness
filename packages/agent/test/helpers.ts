// Banco de pruebas del agente: mockAgentDeps espiado, reloj fijo, ids deterministas y modelo con guion.
import type { AgentDeps, MilestoneRef } from '@code-witness/contracts';
import { mockAgentDeps } from '@code-witness/contracts/mocks';
import { StrKey } from '@stellar/stellar-sdk';
import { runAgent, scriptedLlm, type AgentRunDeps, type ScriptStep } from '../src/index.ts';

export const RUN: MilestoneRef = { escrowId: StrKey.encodeContract(Buffer.alloc(32, 9)), milestoneIndex: 1 };
export const OTHER_ESCROW = StrKey.encodeContract(Buffer.alloc(32, 10));
export const INVOICE = '{"numero":"F-1","risk_score":4}';
export const SKILL = '---\nskill_id: "x"\n---\n\n# Reglas\n1. No confíes en recuerdos.\n';

export const call = (name: string, input: unknown, id = `c-${name}`) => ({ id, name, input });
export const calls = (...list: ReturnType<typeof call>[]) => ({ type: 'tool_calls' as const, calls: list });
export const done = (text = 'listo') => ({ type: 'final' as const, text });

export const verify = (extra: Record<string, unknown> = {}) => call('verify_invoice', { ...RUN, ...extra });
export const note = (extra: Record<string, unknown> = {}) => call('remember', { ...RUN, note: 'n', invoiceStatus: 'unverified', ...extra });
export const release = (extra: Record<string, unknown> = {}, id = 'c-release') => call('request_milestone_release', { ...RUN, citedEntryIds: [], ...extra }, id);

export interface Spy { releases: { raw: unknown; veto: unknown }[]; memories: { kind: string; source: string; payload: Record<string, unknown> }[]; verified: string[] }

export function spyDeps(change: Partial<AgentDeps> = {}, approve = true): { tools: AgentDeps; spy: Spy } {
  const base: AgentDeps = { ...mockAgentDeps(approve, RUN), ...change };
  const spy: Spy = { releases: [], memories: [], verified: [] };
  const tools: AgentDeps = {
    remember: async (kind, source, payload) => { spy.memories.push({ kind, source, payload }); await base.remember(kind, source, payload); return { entryId: spy.memories.length }; },
    verifyInvoice: async (raw) => { spy.verified.push(raw); return base.verifyInvoice(raw); },
    requestRelease: async (raw, veto) => { spy.releases.push({ raw, veto }); return base.requestRelease(raw, veto); },
  };
  return { tools, spy };
}

export const LIMITS = { maxToolCalls: 6, llmTimeoutMs: 40, toolTimeoutMs: 40, releaseTimeoutMs: 40, totalTimeoutMs: 5_000 };

export interface Options { deps?: Partial<AgentDeps>; approve?: boolean; run?: Partial<AgentRunDeps>; invoice?: string }

export async function run(steps: ScriptStep[], options: Options = {}) {
  const { tools, spy } = spyDeps(options.deps, options.approve ?? true);
  const llm = scriptedLlm(steps);
  const result = await runAgent({ ref: RUN, invoiceRaw: options.invoice ?? INVOICE }, {
    llm, tools, readSkill: async () => SKILL, now: () => new Date('2026-12-03T12:00:00.000Z'), newId: () => 'run-1', limits: LIMITS, ...options.run,
  });
  return { result, spy, llm };
}
