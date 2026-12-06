// Reglas de check-env: un .env por proceso (CLAUDE.md §13 y §17) y llaves donde corresponden (§3).
// Lógica pura: recibe lo leído del disco; devuelve hallazgos sin valores.

export const PROCESS_ENVS = ['apps/api/.env', 'apps/antifraud/.env', 'scripts/.env', 'packages/db/.env', 'apps/web/.env.local'] as const;
export type ProcessEnv = (typeof PROCESS_ENVS)[number];

export type CheckCode =
  | 'ENV_NOT_IGNORED' | 'ENV_FILE_MISSING' | 'ENV_EMPTY' | 'ENV_PLACEHOLDER' | 'ENV_PENDING' | 'ENV_FORBIDDEN' | 'ENV_ROOT_FILE'
  | 'SCALE_INVALID' | 'SCALE_MISMATCH' | 'SCALE_POLICY_MISMATCH' | 'SKILL_HASH_MISMATCH' | 'SKILL_UNREADABLE';
export interface Finding { level: 'error' | 'warn'; code: CheckCode; file: string; variable?: string; message: string }

export interface EnvFileState {
  file: ProcessEnv; ignored: boolean; exists: boolean;
  example: ReadonlyMap<string, string>; actual: ReadonlyMap<string, string>;
}

/** Se completan en bloques posteriores (deploy del escrow, Cavos, agente): vacías solo avisan. */
const FILLED_LATER = new Set([
  'NEXT_PUBLIC_ESCROW_CONTRACT_ID', 'USDC_SAC_ID', 'NEXT_PUBLIC_USDC_SAC_ID',
  'TREASURY_CAVOS_PUBKEY', 'NEXT_PUBLIC_CAVOS_APP_ID', 'LLM_API_KEY', 'LLM_MODEL',
]);
/** Vacías son una elección válida. */
const OPTIONAL = new Map([['LLM_BASE_URL', 'vacía; opcional (sin ella el agente usa el adaptador anterior, basado en SDK)']]);
/** apps/api no arranca sin las variables del modelo: allí vacías son error. */
const REQUIRED_IN_API = new Set(['LLM_API_KEY', 'LLM_MODEL']);
const isPending = (file: ProcessEnv, name: string): boolean => FILLED_LATER.has(name) && !(file === 'apps/api/.env' && REQUIRED_IN_API.has(name));
/** Opcionales que pueden faltar o ir vacías sin aviso. */
const SILENT_OPTIONAL = new Set(['RISK_LIST']);
/** La llave del agente vive solo en apps/api (§5); su uso temporal en scripts terminó el 2 dic. */
const SCRIPTS_FORBIDDEN = /^AGENT_SECRET_KEY$/;
const SERVER_FORBIDDEN = /^(ADMIN|SUPPLIER|AUDITOR)_SECRET_KEY$/;
const BROWSER_FORBIDDEN_NAME = /SECRET|API_KEY/;
const CAVOS_SERVER_KEY_PREFIX = 'cav_';
/** Marcadores de los .env.example que deben reemplazarse por el valor real. */
const PLACEHOLDERS = ['CLAVE_LOCAL'];

const finding = (level: Finding['level'], code: CheckCode, file: string, message: string, variable?: string): Finding =>
  ({ level, code, file, message, ...(variable ? { variable } : {}) });

function isForbidden(file: ProcessEnv, name: string, value: string): boolean {
  if (file === 'apps/api/.env' || file === 'apps/antifraud/.env') return SERVER_FORBIDDEN.test(name);
  if (file === 'scripts/.env') return SCRIPTS_FORBIDDEN.test(name);
  if (file === 'apps/web/.env.local') return BROWSER_FORBIDDEN_NAME.test(name) || value.startsWith(CAVOS_SERVER_KEY_PREFIX);
  return false;
}

function forbiddenFindings(state: EnvFileState): Finding[] {
  return [...state.actual]
    .filter(([name, value]) => value !== '' && isForbidden(state.file, name, value))
    .map(([name]) => finding('error', 'ENV_FORBIDDEN', state.file, 'este proceso no puede tener esta llave (§3)', name));
}

function emptyFinding(file: ProcessEnv, name: string): Finding {
  const optional = OPTIONAL.get(name);
  if (optional !== undefined) return finding('warn', 'ENV_PENDING', file, optional, name);
  return isPending(file, name)
    ? finding('warn', 'ENV_PENDING', file, 'vacía; se completa en un bloque posterior', name)
    : finding('error', 'ENV_EMPTY', file, 'vacía', name);
}

function emptyFindings(state: EnvFileState): Finding[] {
  return [...state.example.keys()]
    .filter((name) => !state.actual.get(name) && !SILENT_OPTIONAL.has(name))
    .map((name) => emptyFinding(state.file, name));
}

function placeholderFindings(state: EnvFileState): Finding[] {
  return [...state.actual]
    .filter(([, value]) => PLACEHOLDERS.some((marker) => value.includes(marker)))
    .map(([name]) => finding('error', 'ENV_PLACEHOLDER', state.file, 'conserva el marcador del ejemplo: pon el valor real', name));
}

/** Hallazgos de un .env de proceso. */
export function checkEnvFile(state: EnvFileState): Finding[] {
  const ignored = state.ignored ? [] : [finding('error', 'ENV_NOT_IGNORED', state.file, 'git no lo ignora')];
  if (!state.exists) return [...ignored, finding('error', 'ENV_FILE_MISSING', state.file, 'falta: copia su .env.example')];
  return [...ignored, ...forbiddenFindings(state), ...emptyFindings(state), ...placeholderFindings(state)];
}

/** Un .env en la raíz mezclaría los secretos de todos los procesos (§17). */
export function checkRootEnv(exists: boolean): Finding[] {
  return exists ? [finding('error', 'ENV_ROOT_FILE', '.env', 'no se usa .env en la raíz: un .env por proceso')] : [];
}
