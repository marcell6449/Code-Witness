// Resultado de la compuerta → luces G0-G5 y veredicto. Fail-closed: verde solo si la regla vino como 'ok'
// exactamente una vez; "pagado" solo si además la compuerta aprobó, sin fallos y con hash de pago.
import type { GateCheck, RunGate, RunStop } from '@code-witness/contracts';
import type { GateFailure } from '@code-witness/core/types';

export type GateId = GateCheck['id'];
export type LightState = 'ok' | 'fail' | 'skipped' | 'unknown';
export interface Light { id: GateId; name: string; state: LightState; codes: string[] }
export type VerdictTone = 'paid' | 'blocked' | 'uncertain' | 'none';
export interface Verdict { tone: VerdictTone; title: string; codes: string[]; txHash: string | null }

export const GATE_NAMES: Record<GateId, string> = { G0: 'Política', G1: 'Recibos', G2: 'Escrow', G3: 'Integridad', G4: 'Anclaje', G5: 'Reserva y pago' };
const GATE_IDS = Object.keys(GATE_NAMES) as GateId[];

/** El tipo obliga a explicar cada código que existe en la compuerta. */
export const RULE_TEXT: Record<GateFailure['rule'], string> = {
  INVALID_INTENT: 'la petición del modelo no tiene la forma admitida', INTENT_MISMATCH: 'el modelo pidió otro escrow u otro hito',
  SKILL_POISONING: 'SKILL.md no es el firmado por la tesorería', UNKNOWN_ISSUER: 'firmado por una llave que no es la esperada',
  MISSING_RECEIPT: 'falta un recibo exigido', RECEIPT_REJECTED: 'el recibo es de rechazo', EXPIRED_RECEIPT: 'recibo vencido',
  REPLAYED_RECEIPT: 'recibo ya usado o reservado', NONCE_MISMATCH: 'el recibo no es de la factura vigente',
  PARAMETER_MISMATCH: 'el recibo no coincide con los datos on-chain', EVIDENCE_MISMATCH: 'la evidencia on-chain no es la factura verificada',
  MISSING_ONCHAIN_APPROVAL: 'falta la aprobación on-chain de la tesorería', MILESTONE_NOT_COMPLETED: 'el hito no está completado',
  MILESTONE_DISPUTED: 'el hito está en disputa', PAYLOAD_MISMATCH: 'el contenido guardado no coincide con lo firmado',
  INVALID_HASH: 'hash de memoria o recibo alterado', INVALID_SIG: 'firma inválida', BROKEN_CHAIN: 'la cadena de memoria está rota',
  NOT_ANCHORED: 'lo citado no está anclado en Stellar', ANCHOR_MISMATCH: 'el anclaje no coincide con la base de datos',
  GATE_UNAVAILABLE: 'la compuerta no pudo comprobarlo todo: no se paga', PAYMENT_FAILED: 'el pago falló: no se movió dinero',
  PAYMENT_UNCERTAIN: 'resultado del pago desconocido: hito bloqueado',
};

export const ruleText = (code: string): string => Object.entries(RULE_TEXT).find(([rule]) => rule === code)?.[1] ?? '';

const HEX64 = /^[0-9a-f]{64}$/;
const UNCERTAIN_TITLE = 'Resultado del pago incierto: no reintentar; una persona revisa el hash (scripts/resolve-reservation.ts)';

function lightOf(id: GateId, checks: GateCheck[]): Light {
  const found = checks.filter((check) => check.id === id);
  const [check] = found;
  const state: LightState = found.length === 1 && check ? check.status : 'unknown';
  return { id, name: GATE_NAMES[id], state, codes: state === 'fail' ? [...new Set(check?.codes ?? [])] : [] };
}

export const lightsOf = (gate: RunGate | null): Light[] => GATE_IDS.map((id) => lightOf(id, gate?.checks ?? []));

function paidHash(gate: RunGate): string | null {
  const approved = gate.ok && gate.failures.length === 0 && lightsOf(gate).every((light) => light.state === 'ok');
  return approved && HEX64.test(gate.releaseTxHash ?? '') ? (gate.releaseTxHash ?? null) : null;
}

const verdict = (tone: VerdictTone, title: string, codes: string[] = [], txHash: string | null = null): Verdict => ({ tone, title, codes, txHash });

function withoutGate(stop: RunStop | undefined): Verdict {
  if (stop?.code === 'RELEASE_UNCERTAIN') return verdict('uncertain', UNCERTAIN_TITLE, [stop.code]);
  return verdict('none', stop ? 'La corrida terminó sin pasar por la compuerta: no hubo pago' : 'Sin corrida en esta sesión', stop ? [stop.code] : []);
}

export function verdictOf(gate: RunGate | null, stop?: RunStop): Verdict {
  if (gate === null) return withoutGate(stop);
  const codes = [...new Set(gate.failures.map((failure) => failure.rule))];
  if (codes.includes('PAYMENT_UNCERTAIN')) return verdict('uncertain', UNCERTAIN_TITLE, codes);
  const txHash = paidHash(gate);
  if (txHash !== null) return verdict('paid', 'Compuerta aprobada: pago enviado', [], txHash);
  return verdict('blocked', gate.ok ? 'Respuesta incoherente de la compuerta: no dar el pago por hecho' : 'Pago bloqueado', codes);
}
