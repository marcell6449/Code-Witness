// Coherencia de escala (CLAUDE.md §5 y §10): con DEMO_SCALE activo, el umbral del SKILL.md de apps/api debe
// marcar como alto valor exactamente el hito que exige 2 aprobaciones, y la web debe firmar ese mismo SKILL.md.
// Lógica pura: recibe valores no secretos y el texto del SKILL.md.
import { parseSkillPolicy, skillPolicyHash, toStroops } from '@code-witness/core';
import type { CheckCode, Finding } from './env-check.ts';
import { HIGH_VALUE_INDEX, SCALE_AMOUNTS, type Scale } from './rehearsal-plan.ts';

export interface ScaleInput {
  /** DEMO_SCALE de scripts/.env; undefined si falta (ya lo reporta checkEnvFile). */
  scriptsScale: string | undefined;
  webScale: string | undefined;
  /** Texto del archivo de SKILL_FILE_PATH; null si no se pudo leer; undefined si la variable falta. */
  skill: string | null | undefined;
  webSkillHash: string | undefined;
}

const API = 'apps/api/.env';
const WEB = 'apps/web/.env.local';
const SCRIPTS = 'scripts/.env';

const error = (code: CheckCode, file: string, variable: string, message: string): Finding => ({ level: 'error', code, file, variable, message });

const isScale = (value: string): value is Scale => value === 'rehearsal' || value === 'final';

function scaleFindings({ scriptsScale, webScale }: ScaleInput): Finding[] {
  if (scriptsScale && !isScale(scriptsScale)) return [error('SCALE_INVALID', SCRIPTS, 'DEMO_SCALE', 'debe ser rehearsal o final')];
  if (scriptsScale && webScale && webScale !== scriptsScale) {
    return [error('SCALE_MISMATCH', WEB, 'NEXT_PUBLIC_DEMO_SCALE', `distinta de DEMO_SCALE (${scriptsScale}) de scripts/.env`)];
  }
  return [];
}

function highValueIndexes(skill: string, scale: Scale): number[] {
  const threshold = toStroops(parseSkillPolicy(skill).high_value_threshold_usdc);
  return SCALE_AMOUNTS[scale].flatMap((amount, index) => (toStroops(amount) >= threshold ? [index] : []));
}

function thresholdFindings(skill: string, scale: string | undefined): Finding[] {
  if (!scale || !isScale(scale)) return [];
  const found = highValueIndexes(skill, scale);
  if (found.length === 1 && found[0] === HIGH_VALUE_INDEX) return [];
  const listed = found.length === 0 ? 'ninguno' : found.map((index) => index + 1).join(', ');
  const message = `con DEMO_SCALE=${scale} el umbral marca como alto valor los hitos: ${listed}; debe ser solo el ${HIGH_VALUE_INDEX + 1}`;
  return [error('SCALE_POLICY_MISMATCH', API, 'SKILL_FILE_PATH', message)];
}

function hashFindings(skill: string, webSkillHash: string | undefined): Finding[] {
  if (!webSkillHash || webSkillHash === skillPolicyHash(skill)) return [];
  return [error('SKILL_HASH_MISMATCH', WEB, 'NEXT_PUBLIC_SKILL_POLICY_HASH', 'no es el SHA-256 del SKILL.md de SKILL_FILE_PATH')];
}

function policyFindings({ skill, scriptsScale, webSkillHash }: ScaleInput): Finding[] {
  if (skill === undefined) return [];
  const unreadable = [error('SKILL_UNREADABLE', API, 'SKILL_FILE_PATH', 'no se pudo leer o su front matter no es válido')];
  if (skill === null) return unreadable;
  try {
    return [...thresholdFindings(skill, scriptsScale), ...hashFindings(skill, webSkillHash)];
  } catch {
    return unreadable;
  }
}

/** Hallazgos de escala; vacío si los valores presentes son coherentes. */
export function checkScale(input: ScaleInput): Finding[] {
  return [...scaleFindings(input), ...policyFindings(input)];
}
