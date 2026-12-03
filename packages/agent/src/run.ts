// Bucle del agente (CLAUDE.md §3, §7). Fail-closed: ante salida mal formada, herramienta fuera de la lista,
// límite o tiempo agotado, la corrida termina sin pedir el pago. Cada turno trae al menos una llamada, así
// que el límite de llamadas acota también las vueltas al modelo.
import type { RunStop } from '@code-witness/contracts';
import { execute, release } from './execute.ts';
import { parseReply, type LlmMessage, type LlmReply, type LlmToolCall, type LlmToolResult } from './llm.ts';
import { operatorMessage, systemPrompt } from './prompt.ts';
import { Session, Stop, TimedOut, type AgentRunDeps, type RunInput, type RunResult } from './session.ts';
import { planTurn, RELEASE_TOOL, TOOLS, type ToolAction } from './tools.ts';

async function readSkill(session: Session): Promise<string> {
  try {
    return await session.within(session.deps.limits.toolTimeoutMs, () => session.deps.readSkill());
  } catch (error) {
    if (error instanceof Stop) throw error;
    session.report('SKILL_UNREADABLE', error);
    throw new Stop('SKILL_UNREADABLE', 'no se pudo leer SKILL.md');
  }
}

/** Una vuelta del modelo. El detalle del fallo del proveedor solo va al log: puede traer datos sensibles. */
async function ask(session: Session, system: string, messages: LlmMessage[]): Promise<LlmReply> {
  const { llm, limits } = session.deps;
  let raw: unknown;
  try {
    raw = await session.within(limits.llmTimeoutMs, (signal) => llm.complete({ system, tools: TOOLS, messages: [...messages] }, signal));
  } catch (error) {
    if (error instanceof Stop) throw error;
    const code = error instanceof TimedOut ? 'LLM_TIMEOUT' : 'LLM_ERROR';
    session.report(code, error);
    throw new Stop(code, code === 'LLM_TIMEOUT' ? 'el modelo no respondió a tiempo' : 'la llamada al modelo falló');
  }
  const reply = parseReply(raw);
  if (reply === null) throw new Stop('LLM_MALFORMED_OUTPUT', 'la respuesta del modelo no tiene la forma esperada');
  return reply;
}

function toolCallsOf(session: Session, reply: LlmReply): Extract<LlmReply, { type: 'tool_calls' }> {
  if (reply.type === 'tool_calls') return reply;
  if (reply.type === 'refusal') throw new Stop('LLM_REFUSAL', 'el modelo se negó a continuar');
  if (reply.type === 'truncated') throw new Stop('LLM_TRUNCATED', 'la respuesta del modelo quedó cortada');
  session.emit('model_text', reply.text);
  throw new Stop('NO_RELEASE_REQUESTED', 'el modelo terminó sin pedir la liberación');
}

function planned(session: Session, calls: LlmToolCall[], used: number): ToolAction[] {
  const plan = planTurn(calls, session.input.ref, session.deps.limits.maxToolCalls - used);
  if (!plan.ok) throw new Stop(plan.code, plan.message);
  return plan.actions;
}

/** Resultados para el modelo, o null si el turno pidió la liberación (la corrida ha terminado). */
async function runTurn(session: Session, actions: ToolAction[]): Promise<LlmToolResult[] | null> {
  const results: LlmToolResult[] = [];
  for (const action of actions) {
    if (action.tool === RELEASE_TOOL) {
      await release(session, action);
      return null;
    }
    results.push(await execute(session, action));
  }
  return results;
}

async function converse(session: Session, system: string): Promise<void> {
  const messages: LlmMessage[] = [{ role: 'user', text: operatorMessage(session.input.ref, session.input.invoiceRaw) }];
  let used = 0;
  for (;;) {
    const reply = toolCallsOf(session, await ask(session, system, messages));
    const actions = planned(session, reply.calls, used);
    used += actions.length;
    const results = await runTurn(session, actions);
    if (results === null) return;
    messages.push({ role: 'assistant', calls: reply.calls, providerState: reply.providerState }, { role: 'tool', results });
  }
}

async function drive(session: Session): Promise<void> {
  const { ref, invoiceRaw } = session.input;
  session.emit('run_started', `corrida ${session.runId}: hito ${ref.milestoneIndex} del escrow ${ref.escrowId}`);
  const system = systemPrompt(await readSkill(session));
  await session.remember('intent', 'human', { request: 'procesar hito', escrowId: ref.escrowId, milestoneIndex: ref.milestoneIndex });
  await session.remember('evidence', 'invoice', { invoiceRaw });
  await converse(session, system);
}

function stopOf(session: Session, error: unknown): RunStop {
  if (error instanceof Stop) return { code: error.code, message: error.message };
  session.report('AGENT_INTERNAL', error);
  return { code: 'AGENT_INTERNAL', message: 'error interno del agente' };
}

/** La memoria sin escribir se informa como parada salvo que otra más grave ya explique el final. */
function finalStop(session: Session, stop: RunStop | null): RunStop | null {
  const explains = stop !== null && stop.code !== 'NO_RELEASE_REQUESTED';
  if (!session.memoryFailed || explains) return stop;
  return { code: 'MEMORY_WRITE_FAILED', message: 'no se pudo escribir la memoria de la corrida: no se paga' };
}

/** Una corrida completa. No lanza: todo final queda en `gate` o en `stop`. */
export async function runAgent(input: RunInput, deps: AgentRunDeps): Promise<RunResult> {
  const session = new Session(input, deps);
  let stop: RunStop | null = null;
  try {
    await drive(session);
  } catch (error) {
    stop = stopOf(session, error);
  }
  stop = finalStop(session, stop);
  if (stop !== null) session.emit('error', `${stop.code}: ${stop.message}`);
  return { runId: session.runId, events: session.events, gate: session.gate, stop };
}
