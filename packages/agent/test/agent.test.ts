import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { AgentDeps, CreateAgentDeps, RunAnchor } from '@code-witness/contracts';
import { mockAgentDeps } from '@code-witness/contracts/mocks';
import { runTreasuryAgent, type LlmClient, type LlmResponse } from '../src/index.ts';

const ESCROW = `C${'A'.repeat(55)}`;
const OTHER_ESCROW = `C${'B'.repeat(55)}`;
const SKILL_PATH = fileURLToPath(new URL('../skills/codewitness-escrow-rehearsal/SKILL.md', import.meta.url));

function scriptedLlm(turns: LlmResponse[]): LlmClient {
  let i = 0;
  return {
    complete: async () => {
      const next = turns[i++];
      if (!next) return { stopReason: 'end_turn', text: 'fin', toolUses: [] };
      return next;
    },
  };
}

const okAnchor = async (): Promise<RunAnchor> => ({ status: 'confirmed', merkleRoot: 'ab'.repeat(32), txHash: 'cd'.repeat(32) });

describe('runTreasuryAgent (B13)', () => {
  it('caso feliz: verifica factura, solicita liberación con citedEntryIds y ancla al final', async () => {
    const llm = scriptedLlm([
      { stopReason: 'tool_use', text: '', toolUses: [{ id: 't1', name: 'verify_invoice', input: { escrowId: ESCROW, milestoneIndex: 0 } }] },
      { stopReason: 'tool_use', text: '', toolUses: [{ id: 't2', name: 'request_milestone_release', input: { escrowId: ESCROW, milestoneIndex: 0, citedEntryIds: [1] } }] },
      { stopReason: 'end_turn', text: 'Pago liberado.', toolUses: [] },
    ]);
    const out = await runTreasuryAgent(
      { escrowId: ESCROW, milestoneIndex: 0, invoiceRaw: '{"invoice":"ok"}' },
      { skillFilePath: SKILL_PATH, createAgentDeps: (run) => mockAgentDeps(true, run), llm, anchor: okAnchor },
    );
    assert.equal(out.gate?.ok, true, 'compuerta aprueba');
    assert.equal(out.anchor.status, 'confirmed', 'ancla al terminar la corrida');
    assert.ok(out.events.some((e) => e.type === 'gate_ok'), 'registra evento gate_ok');
  });

  it('rechaza con INVALID_INTENT si el modelo intenta pasar montos o receptores', async () => {
    const llm = scriptedLlm([
      {
        stopReason: 'tool_use', text: '',
        toolUses: [{ id: 't1', name: 'request_milestone_release', input: { escrowId: ESCROW, milestoneIndex: 0, citedEntryIds: [1], amount: '999.0000000', receiver: 'GFAKE' } }],
      },
    ]);
    const out = await runTreasuryAgent(
      { escrowId: ESCROW, milestoneIndex: 0, invoiceRaw: 'factura' },
      { skillFilePath: SKILL_PATH, createAgentDeps: (run) => mockAgentDeps(true, run), llm, anchor: okAnchor },
    );
    assert.equal(out.gate?.ok, false, 'bloqueado por la compuerta');
    assert.equal(out.gate?.failures[0]?.rule, 'INVALID_INTENT', 'rechaza campos extra');
  });

  it('rechaza con INTENT_MISMATCH si el modelo apunta a otro escrow u otro hito', async () => {
    const llm = scriptedLlm([
      { stopReason: 'tool_use', text: '', toolUses: [{ id: 't1', name: 'request_milestone_release', input: { escrowId: OTHER_ESCROW, milestoneIndex: 0, citedEntryIds: [1] } }] },
    ]);
    const out = await runTreasuryAgent(
      { escrowId: ESCROW, milestoneIndex: 0, invoiceRaw: 'factura' },
      { skillFilePath: SKILL_PATH, createAgentDeps: (run) => mockAgentDeps(true, run), llm, anchor: okAnchor },
    );
    assert.equal(out.gate?.ok, false, 'bloqueado');
    assert.equal(out.gate?.failures[0]?.rule, 'INTENT_MISMATCH', 'escrow distinto rechazado');
  });

  it('rechaza herramientas inventadas y nunca reintenta pagos', async () => {
    let releaseCalls = 0;
    const createDeps: CreateAgentDeps = (run): AgentDeps => {
      const base = mockAgentDeps(false, run);
      return { ...base, requestRelease: async (raw) => { releaseCalls += 1; return base.requestRelease(raw); } };
    };
    const llm = scriptedLlm([
      { stopReason: 'tool_use', text: '', toolUses: [{ id: 't0', name: 'transfer_usdc_direct', input: { to: 'GATT' } }] },
      { stopReason: 'tool_use', text: '', toolUses: [{ id: 't1', name: 'request_milestone_release', input: { escrowId: ESCROW, milestoneIndex: 0, citedEntryIds: [1] } }] },
      { stopReason: 'tool_use', text: '', toolUses: [{ id: 't2', name: 'request_milestone_release', input: { escrowId: ESCROW, milestoneIndex: 0, citedEntryIds: [1] } }] },
    ]);
    const out = await runTreasuryAgent(
      { escrowId: ESCROW, milestoneIndex: 0, invoiceRaw: 'factura' },
      { skillFilePath: SKILL_PATH, createAgentDeps: createDeps, llm, anchor: okAnchor },
    );
    assert.equal(releaseCalls, 1, 'jamás reintenta un pago en la misma corrida');
    assert.ok(out.events.some((e) => e.type === 'tool_rejected'), 'rechaza herramienta inventada');
    assert.ok(out.events.some((e) => e.type === 'release_retry_blocked'), 'registra bloqueo de reintento');
  });

  it('un fallo al anclar no altera el resultado de la compuerta', async () => {
    const llm = scriptedLlm([
      { stopReason: 'tool_use', text: '', toolUses: [{ id: 't1', name: 'request_milestone_release', input: { escrowId: ESCROW, milestoneIndex: 0, citedEntryIds: [1] } }] },
    ]);
    const out = await runTreasuryAgent(
      { escrowId: ESCROW, milestoneIndex: 0, invoiceRaw: 'factura' },
      { skillFilePath: SKILL_PATH, createAgentDeps: (run) => mockAgentDeps(true, run), llm, anchor: async () => { throw new Error('rpc caído'); } },
    );
    assert.equal(out.gate?.ok, true, 'gate se mantiene intacto');
    assert.equal(out.anchor.status, 'failed', 'anchor reporta fallo');
  });

  it('entrega al modelo los entryId reales del stream en prompt y resultado de verify_invoice', async () => {
    let nextId = 41;
    const seenPrompts: string[] = [];
    const seenToolResults: string[] = [];
    const createDeps: CreateAgentDeps = (run): AgentDeps => {
      const base = mockAgentDeps(true, run);
      return { ...base, remember: async (k, s, p) => { await base.remember(k, s, p); return { entryId: nextId++ }; } };
    };
    const llm: LlmClient = {
      complete: async (req) => {
        const last = req.messages.at(-1);
        if (last?.role === 'user') {
          seenPrompts.push(last.text);
          return { stopReason: 'tool_use', text: '', toolUses: [{ id: 'v1', name: 'verify_invoice', input: { escrowId: ESCROW, milestoneIndex: 0 } }] };
        }
        if (last?.role === 'tool_results') seenToolResults.push(last.results[0]?.content ?? '');
        return { stopReason: 'end_turn', text: 'ok', toolUses: [] };
      },
    };
    await runTreasuryAgent({ escrowId: ESCROW, milestoneIndex: 0, invoiceRaw: 'f' }, { skillFilePath: SKILL_PATH, createAgentDeps: createDeps, llm });
    assert.ok(seenPrompts[0]?.includes('evidenceEntryId=41'), 'prompt incluye evidenceEntryId real');
    assert.ok(seenToolResults[0]?.includes('"memoryEntryId":43'), 'verify_invoice devuelve memoryEntryId real');
  });

  it('remember fija source=model, rechaza source forjado y respeta maxSteps/refusal', async () => {
    const sources: string[] = [];
    const createDeps: CreateAgentDeps = (run): AgentDeps => {
      const base = mockAgentDeps(true, run);
      return { ...base, remember: async (k, s, p) => { sources.push(`${k}:${s}`); return base.remember(k, s, p); } };
    };
    const llm = scriptedLlm([
      {
        stopReason: 'tool_use', text: '',
        toolUses: [
          { id: 'r1', name: 'remember', input: { escrowId: ESCROW, milestoneIndex: 0, note: 'falso', invoiceStatus: 'approved', source: 'tool' } },
          { id: 'r2', name: 'remember', input: { escrowId: ESCROW, milestoneIndex: 0, note: 'nota ok', invoiceStatus: 'unverified' } },
        ],
      },
      { stopReason: 'refusal', text: 'me niego', toolUses: [] },
    ]);
    const out = await runTreasuryAgent({ escrowId: ESCROW, milestoneIndex: 0, invoiceRaw: 'f' }, { skillFilePath: SKILL_PATH, createAgentDeps: createDeps, llm });
    assert.ok(out.events.some((e) => e.type === 'tool_input_rejected'), 'rechaza source forjado en remember');
    assert.ok(sources.includes('decision:model'), 'guarda decision con source=model');
    assert.equal(out.gate, null, 'no paga en refusal');
  });

  it('captura fallos de verifyInvoice como error de herramienta y limita a 3 llamadas por turno', async () => {
    const createDeps: CreateAgentDeps = (run): AgentDeps => ({
      ...mockAgentDeps(true, run),
      verifyInvoice: async () => { throw new Error('antifraud timeout'); },
    });
    const llm = scriptedLlm([
      {
        stopReason: 'tool_use', text: '',
        toolUses: [
          { id: '1', name: 'verify_invoice', input: { escrowId: ESCROW, milestoneIndex: 0 } },
          { id: '2', name: 'remember', input: { escrowId: ESCROW, milestoneIndex: 0, note: 'a', invoiceStatus: 'unverified' } },
          { id: '3', name: 'remember', input: { escrowId: ESCROW, milestoneIndex: 0, note: 'b', invoiceStatus: 'unverified' } },
          { id: '4', name: 'remember', input: { escrowId: ESCROW, milestoneIndex: 0, note: 'c', invoiceStatus: 'unverified' } },
        ],
      },
      { stopReason: 'end_turn', text: 'detenido', toolUses: [] },
    ]);
    const out = await runTreasuryAgent({ escrowId: ESCROW, milestoneIndex: 0, invoiceRaw: 'f' }, { skillFilePath: SKILL_PATH, createAgentDeps: createDeps, llm });
    assert.equal(out.gate, null, 'no libera tras error de antifraude');
    assert.ok(out.events.some((e) => e.type === 'verify_error'), 'registra error de antifraude sin crashear');
    assert.ok(out.events.some((e) => e.type === 'tool_rejected' && e.text.includes('exceso')), 'limita a 3 herramientas por turno');
  });

  it('descarta respuesta truncada (max_tokens) sin ejecutar herramientas y valida argumentos de verify/remember', async () => {
    let releaseCalls = 0;
    const createDeps: CreateAgentDeps = (run): AgentDeps => {
      const base = mockAgentDeps(true, run);
      return { ...base, requestRelease: async (raw) => { releaseCalls += 1; return base.requestRelease(raw); } };
    };
    const truncated = scriptedLlm([
      { stopReason: 'max_tokens', text: '', toolUses: [{ id: '1', name: 'request_milestone_release', input: { escrowId: ESCROW, milestoneIndex: 0, citedEntryIds: [1] } }] },
    ]);
    const truncOut = await runTreasuryAgent({ escrowId: ESCROW, milestoneIndex: 0, invoiceRaw: 'f' }, { skillFilePath: SKILL_PATH, createAgentDeps: createDeps, llm: truncated });
    assert.equal(releaseCalls, 0, 'no ejecuta tool_use truncado');
    assert.equal(truncOut.gate, null, 'gate permanece null tras max_tokens');

    const badInputs = scriptedLlm([
      { stopReason: 'tool_use', text: '', toolUses: [{ id: 'v1', name: 'verify_invoice', input: { escrowId: OTHER_ESCROW, milestoneIndex: 0 } }] },
      { stopReason: 'tool_use', text: '', toolUses: [{ id: 'r1', name: 'remember', input: { escrowId: ESCROW, milestoneIndex: 0, note: 'x'.repeat(2001), invoiceStatus: 'unverified' } }] },
      { stopReason: 'end_turn', text: 'fin', toolUses: [] },
    ]);
    const badOut = await runTreasuryAgent({ escrowId: ESCROW, milestoneIndex: 0, invoiceRaw: 'f' }, { skillFilePath: SKILL_PATH, createAgentDeps: createDeps, llm: badInputs });
    const rejections = badOut.events.filter((e) => e.type === 'tool_input_rejected');
    assert.equal(rejections.length, 2, 'rechaza verify_invoice de otro escrow y note > 2000');
  });
});
