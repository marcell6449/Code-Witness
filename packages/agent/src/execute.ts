// Ejecución de las llamadas ya revisadas. Nada se reintenta; la liberación se pide una sola vez.
import type { RunGate } from '@code-witness/contracts';
import type { GateFailure } from '@code-witness/core';
import type { LlmToolResult } from './llm.ts';
import { Stop, TimedOut, type Session } from './session.ts';
import { RELEASE_TOOL, REMEMBER_TOOL, VERIFY_TOOL, type ToolAction } from './tools.ts';

export const MEMORY_VETO: GateFailure = { rule: 'GATE_UNAVAILABLE', detail: 'no se pudo escribir la memoria de la corrida: no se paga' };
const UNCERTAIN_RELEASE = 'no se conoce el resultado de la liberación: no reintentar; consultar por hash con scripts/resolve-reservation.ts';

type Verify = Extract<ToolAction, { tool: typeof VERIFY_TOOL }>;
type Remember = Extract<ToolAction, { tool: typeof REMEMBER_TOOL }>;
type Release = Extract<ToolAction, { tool: typeof RELEASE_TOOL }>;

const answer = (id: string, content: unknown): LlmToolResult => ({ id, content: JSON.stringify(content) });

async function verify(session: Session, action: Verify): Promise<LlmToolResult> {
  const { tools, limits } = session.deps;
  session.emit('tool_call', VERIFY_TOOL);
  let receipt: Awaited<ReturnType<typeof tools.verifyInvoice>>;
  try {
    receipt = await session.within(limits.toolTimeoutMs, () => tools.verifyInvoice(session.input.invoiceRaw));
  } catch (error) {
    if (error instanceof Stop) throw error;
    const code = error instanceof TimedOut ? 'TOOL_TIMEOUT' : 'TOOL_FAILED';
    session.report(code, error);
    throw new Stop(code, 'la verificación antifraude no respondió correctamente');
  }
  session.emit('tool_result', `antifraude: ${receipt.result} ${receipt.reasons.join(', ')}`.trim());
  const entryId = await session.remember('tool_output', 'tool', { tool: VERIFY_TOOL, receiptId: receipt.receiptId, result: receipt.result, reasons: receipt.reasons });
  return answer(action.id, { result: receipt.result, reasons: receipt.reasons, entryId });
}

async function note(session: Session, action: Remember): Promise<LlmToolResult> {
  session.emit('tool_call', `${REMEMBER_TOOL}: ${action.note}`);
  const entryId = await session.remember('decision', 'model', { note: action.note, invoiceStatus: action.invoiceStatus });
  return answer(action.id, entryId === null ? { error: 'MEMORY_WRITE_FAILED' } : { entryId });
}

async function askGate(session: Session, rawIntent: unknown): Promise<RunGate> {
  const veto = session.memoryFailed ? MEMORY_VETO : undefined;
  try {
    return await session.releaseWithin(() => session.deps.tools.requestRelease(rawIntent, veto));
  } catch (error) {
    if (error instanceof Stop) throw error;
    session.report('RELEASE_UNCERTAIN', error);
    throw new Stop('RELEASE_UNCERTAIN', UNCERTAIN_RELEASE);
  }
}

const describeGate = (gate: RunGate): string =>
  (gate.ok ? `compuerta aprobó; pago ${gate.releaseTxHash ?? 'sin hash'}` : `compuerta bloqueó: ${gate.failures.map((failure) => failure.rule).join(', ')}`);

/** Pide la liberación. Con su resultado la corrida termina: no hay otro turno ni otra petición. */
export async function release(session: Session, action: Release): Promise<void> {
  const asked = String(JSON.stringify(action.rawIntent));
  session.emit('tool_call', `${RELEASE_TOOL} ${asked}`);
  await session.remember('tool_call', 'model', { tool: RELEASE_TOOL, input: asked });
  session.gate = await askGate(session, action.rawIntent);
  session.emit('gate', describeGate(session.gate));
  const { ok, failures, releaseTxHash } = session.gate;
  await session.remember('decision', 'tool', { tool: RELEASE_TOOL, ok, rules: failures.map((failure) => failure.rule), releaseTxHash: releaseTxHash ?? null });
}

export function execute(session: Session, action: Verify | Remember): Promise<LlmToolResult> {
  return action.tool === VERIFY_TOOL ? verify(session, action) : note(session, action);
}
