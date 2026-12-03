// Respuesta de POST /api/agent/run leída campo por campo antes de pintar nada.
import type { ApiContract, RunAnchor, RunEvent, RunGate } from '@code-witness/contracts';
import type { GateFailure } from '@code-witness/core/types';
import { RULE_TEXT } from './gate-lights.ts';
import { flag, integer, list, object, oneOf, text, type Json } from './shape.ts';

export type RunOutcome = ApiContract['POST /api/agent/run']['out'];

const RULES = Object.keys(RULE_TEXT) as GateFailure['rule'][];
const rule = (value: unknown, path: string): GateFailure['rule'] => oneOf(value, RULES, path);

function event(value: unknown, path: string): RunEvent {
  const e = object(value, path);
  return { at: text(e['at'], `${path}.at`), type: text(e['type'], `${path}.type`), text: text(e['text'], `${path}.text`) };
}

function failure(value: unknown, path: string): GateFailure {
  const f = object(value, path);
  return { rule: rule(f['rule'], `${path}.rule`), detail: text(f['detail'], `${path}.detail`) };
}

function check(value: unknown, path: string): RunGate['checks'][number] {
  const c = object(value, path);
  const id = oneOf(c['id'], ['G0', 'G1', 'G2', 'G3', 'G4', 'G5'], `${path}.id`);
  const status = oneOf(c['status'], ['ok', 'fail', 'skipped'], `${path}.status`);
  return c['codes'] === undefined ? { id, status } : { id, status, codes: list(c['codes'], `${path}.codes`, rule) };
}

const optionalText = <K extends string>(source: Json, key: K): Partial<Record<K, string>> =>
  (source[key] === undefined ? {} : ({ [key]: text(source[key], key) } as Record<K, string>));

function gateOf(value: unknown): RunGate | null {
  if (value === null) return null;
  const g = object(value, 'gate');
  return {
    ok: flag(g['ok'], 'gate.ok'), auditLogId: integer(g['auditLogId'], 'gate.auditLogId'),
    failures: list(g['failures'], 'gate.failures', failure), checks: list(g['checks'], 'gate.checks', check),
    ...optionalText(g, 'releaseTxHash'), ...optionalText(g, 'merkleRootHex'), ...optionalText(g, 'anchorTxHash'),
  };
}

function anchorOf(value: unknown): RunAnchor {
  const a = object(value, 'anchor');
  const status = oneOf(a['status'], ['confirmed', 'nothing_to_anchor', 'failed'], 'anchor.status');
  if (status === 'nothing_to_anchor') return { status };
  if (status === 'failed') return { status, code: text(a['code'], 'anchor.code'), message: text(a['message'], 'anchor.message') };
  return { status, merkleRoot: text(a['merkleRoot'], 'anchor.merkleRoot'), txHash: text(a['txHash'], 'anchor.txHash') };
}

function stopOf(value: unknown): Pick<RunOutcome, 'stop'> {
  if (value === undefined) return {};
  const s = object(value, 'stop');
  return { stop: { code: text(s['code'], 'stop.code'), message: text(s['message'], 'stop.message') } };
}

export function parseRun(body: unknown): RunOutcome {
  const source = object(body, 'run');
  return { events: list(source['events'], 'events', event), gate: gateOf(source['gate']), anchor: anchorOf(source['anchor']), ...stopOf(source['stop']) };
}
