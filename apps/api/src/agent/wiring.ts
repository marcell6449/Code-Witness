// Dependencias reales de POST /api/agent/run: las AgentDeps y el anclador (con su mutex) del único
// createWitness del proceso, y el SKILL.md del disco como contexto de solo lectura para el modelo.
import { readFile } from 'node:fs/promises';
import { DEFAULT_LIMITS, type LlmClient } from '@code-witness/agent';
import type { WitnessWiring } from '../gate/gate-wiring.ts';
import type { RunServiceDeps } from './run-service.ts';

/** Resolver un lote pendiente y crear otro: dos esperas de confirmación de 20 s y sus llamadas. */
const ANCHOR_TIMEOUT_MS = 60_000;

export interface AgentSources { witness: WitnessWiring; skillFilePath: string; llm: LlmClient | null }

export function createRunServiceDeps(sources: AgentSources): RunServiceDeps {
  return {
    llm: sources.llm,
    createAgentDeps: sources.witness.createAgentDeps,
    anchorNow: () => sources.witness.anchorer.anchorNow(),
    readSkill: () => readFile(sources.skillFilePath, 'utf8'),
    now: () => new Date(), limits: DEFAULT_LIMITS, anchorTimeoutMs: ANCHOR_TIMEOUT_MS,
  };
}
