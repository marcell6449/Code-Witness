// AgentDeps para B (packages/contracts): una por corrida, atada al hito que pidió el operador. El agente
// solo recuerda, pide verificar la factura y pide la liberación; ninguna herramienta paga sin la compuerta.
import type { CreateAgentDeps } from '@code-witness/contracts';
import type { Gate, MemoryWriter } from '@code-witness/core';
import type { VerifyInvoice } from './antifraud-client.ts';

export interface AgentWiring {
  memory: MemoryWriter;
  verifyInvoice: VerifyInvoice;
  /** SHA256 del SKILL.md del disco (la política que el antifraude ata al recibo). */
  skillPolicyHash: () => Promise<string>;
  gate: Gate;
}

export function createAgentDepsFactory(wiring: AgentWiring): CreateAgentDeps {
  return (run) => ({
    remember: async (kind, source, payload) => ({ entryId: (await wiring.memory.remember(run, kind, source, payload)).entryId }),
    verifyInvoice: async (invoiceRaw) => wiring.verifyInvoice(run, await wiring.skillPolicyHash(), invoiceRaw),
    requestRelease: (rawIntent, veto) => wiring.gate.requestRelease(run, rawIntent, veto),
  });
}
