// Reglas de check-env: un .env por proceso (CLAUDE.md §13 y §17) y llaves donde corresponden (§3).
// Lógica pura: recibe lo leído del disco y la fecha; devuelve hallazgos sin valores.

export const PROCESS_ENVS = ['apps/api/.env', 'apps/antifraud/.env', 'scripts/.env', 'packages/db/.env', 'apps/web/.env.local'] as const;
export type ProcessEnv = (typeof PROCESS_ENVS)[number];

export type CheckCode = 'ENV_NOT_IGNORED' | 'ENV_FILE_MISSING' | 'ENV_EMPTY' | 'ENV_PLACEHOLDER' | 'ENV_PENDING' | 'ENV_FORBIDDEN' | 'ENV_TEMPORARY_SECRET' | 'ENV_ROOT_FILE';
export interface Finding { level: 'error' | 'warn'; code: CheckCode; file: string; variable?: string; message: string }

export interface EnvFileState {
  file: ProcessEnv; ignored: boolean; exists: boolean;
  example: ReadonlyMap<string, string>; actual: ReadonlyMap<string, string>;
}

/** Se completan en bloques posteriores (deploy del escrow, Cavos, agente): vacías solo avisan. */
const FILLED_LATER = new Set([
  'ESCROW_CONTRACT_ID', 'NEXT_PUBLIC_ESCROW_CONTRACT_ID', 'USDC_SAC_ID', 'NEXT_PUBLIC_USDC_SAC_ID',
  'TREASURY_CAVOS_PUBKEY', 'NEXT_PUBLIC_CAVOS_APP_ID', 'LLM_API_KEY', 'LLM_MODEL',
]);
/** Llave temporal de rehearsal.ts (§5): vacía es lo correcto; con valor, solo hasta el 2 dic. */
const TEMPORARY_SECRET = { file: 'scripts/.env', variable: 'AGENT_SECRET_KEY', removeFrom: '2026-12-03' } as const;
const SERVER_FORBIDDEN = /^(ADMIN|SUPPLIER|AUDITOR)_SECRET_KEY$/;
const BROWSER_FORBIDDEN_NAME = /SECRET|API_KEY/;
const CAVOS_SERVER_KEY_PREFIX = 'cav_';
/** Marcadores de los .env.example que deben reemplazarse por el valor real. */
const PLACEHOLDERS = ['CLAVE_LOCAL'];

const finding = (level: Finding['level'], code: CheckCode, file: string, message: string, variable?: string): Finding =>
  ({ level, code, file, message, ...(variable ? { variable } : {}) });

function isForbidden(file: ProcessEnv, name: string, value: string): boolean {
  if (file === 'apps/api/.env' || file === 'apps/antifraud/.env') return SERVER_FORBIDDEN.test(name);
  if (file === 'apps/web/.env.local') return BROWSER_FORBIDDEN_NAME.test(name) || value.startsWith(CAVOS_SERVER_KEY_PREFIX);
  return false;
}

function forbiddenFindings(state: EnvFileState): Finding[] {
  return [...state.actual]
    .filter(([name, value]) => value !== '' && isForbidden(state.file, name, value))
    .map(([name]) => finding('error', 'ENV_FORBIDDEN', state.file, 'este proceso no puede tener esta llave (§3)', name));
}

function emptyFindings(state: EnvFileState): Finding[] {
  return [...state.example.keys()]
    .filter((name) => !state.actual.get(name))
    .filter((name) => !(state.file === TEMPORARY_SECRET.file && name === TEMPORARY_SECRET.variable))
    .map((name) => FILLED_LATER.has(name)
      ? finding('warn', 'ENV_PENDING', state.file, 'vacía; se completa en un bloque posterior', name)
      : finding('error', 'ENV_EMPTY', state.file, 'vacía', name));
}

function placeholderFindings(state: EnvFileState): Finding[] {
  return [...state.actual]
    .filter(([, value]) => PLACEHOLDERS.some((marker) => value.includes(marker)))
    .map(([name]) => finding('error', 'ENV_PLACEHOLDER', state.file, 'conserva el marcador del ejemplo: pon el valor real', name));
}

function temporaryFindings(state: EnvFileState, today: string): Finding[] {
  if (state.file !== TEMPORARY_SECRET.file || !state.actual.get(TEMPORARY_SECRET.variable)) return [];
  const expired = today >= TEMPORARY_SECRET.removeFrom;
  const message = expired ? 'debía borrarse desde el 3 dic (§5)' : 'temporal: borrarla desde el 3 dic (§5)';
  return [finding(expired ? 'error' : 'warn', 'ENV_TEMPORARY_SECRET', state.file, message, TEMPORARY_SECRET.variable)];
}

/** Hallazgos de un .env de proceso. `today` en formato YYYY-MM-DD. */
export function checkEnvFile(state: EnvFileState, today: string): Finding[] {
  const ignored = state.ignored ? [] : [finding('error', 'ENV_NOT_IGNORED', state.file, 'git no lo ignora')];
  if (!state.exists) return [...ignored, finding('error', 'ENV_FILE_MISSING', state.file, 'falta: copia su .env.example')];
  return [...ignored, ...forbiddenFindings(state), ...emptyFindings(state), ...placeholderFindings(state), ...temporaryFindings(state, today)];
}

/** Un .env en la raíz mezclaría los secretos de todos los procesos (§17). */
export function checkRootEnv(exists: boolean): Finding[] {
  return exists ? [finding('error', 'ENV_ROOT_FILE', '.env', 'no se usa .env en la raíz: un .env por proceso')] : [];
}
