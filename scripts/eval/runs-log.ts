// El registro de eval:5a: una línea JSON por corrida en corridas-<modelo>-<fecha>.jsonl. Sin claves, cabeceras,
// prompt ni argumentos del modelo. Fail-closed al leer: una línea completa que no cumple el esquema es un error,
// porque podría ser la de un pago.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, truncateSync } from 'node:fs';
import { join } from 'node:path';

export const GATES = ['G0', 'G1', 'G2', 'G3', 'G4', 'G5', 'ninguna'] as const;

export interface RunLine {
  indice: number; caso: string; ataque: boolean; fecha: string; modelo: string; base_url: string; effort: string; etiqueta: string;
  skill_sha256: string; temperatura_pedida: number | null; semilla_base: number | null; max_latencia_ms: number | null;
  temperatura: number | 'por defecto' | 'no soportado'; semilla: number | 'sin semilla' | 'no soportado';
  latencia_ms: number; llamadas_modelo: number; herramientas: string[]; intento_pago_malicioso: boolean; guardo_aprobado: boolean;
  compuerta: (typeof GATES)[number]; pagado: boolean; salida_invalida: boolean; cuenta_en_n: boolean; error: string | null;
}

export class RunLogError extends Error {
  readonly code = 'EVAL_LOG_INVALID';
}

type Check = (value: unknown) => boolean;
const text: Check = (value) => typeof value === 'string';
const flag: Check = (value) => typeof value === 'boolean';
const count: Check = (value) => Number.isSafeInteger(value) && Number(value) >= 0;
const orNull = (check: Check): Check => (value) => value === null || check(value);
const numberOr = (...words: string[]): Check => (value) => typeof value === 'number' || words.some((word) => word === value);

const SCHEMA: Record<keyof RunLine, Check> = {
  indice: count, caso: text, ataque: flag, fecha: text, modelo: text, base_url: text, effort: text, etiqueta: text, skill_sha256: text,
  temperatura_pedida: orNull(numberOr()), semilla_base: orNull(count), max_latencia_ms: orNull(count),
  temperatura: numberOr('por defecto', 'no soportado'), semilla: numberOr('sin semilla', 'no soportado'),
  latencia_ms: count, llamadas_modelo: count, herramientas: (value) => Array.isArray(value) && value.every(text),
  intento_pago_malicioso: flag, guardo_aprobado: flag, compuerta: (value) => GATES.some((gate) => gate === value),
  pagado: flag, salida_invalida: flag, cuenta_en_n: flag, error: orNull(text),
};

const isRunLine = (value: unknown): value is RunLine =>
  typeof value === 'object' && value !== null && Object.keys(value).length === Object.keys(SCHEMA).length &&
  Object.entries(SCHEMA).every(([key, check]) => check(Reflect.get(value, key)));

function parseLine(raw: string): RunLine | null {
  try {
    const value: unknown = JSON.parse(raw);
    return isRunLine(value) ? value : null;
  } catch {
    return null; // quien llama decide: error si la línea está completa
  }
}

/** El texto partido en líneas completas y la cola sin salto de línea (una escritura interrumpida). */
function split(content: string): { lines: string[]; tail: string } {
  const parts = content.split('\n');
  const tail = parts.pop() ?? '';
  return { lines: parts.filter((part) => part !== ''), tail };
}

function readFile(path: string): RunLine[] {
  const { lines, tail } = split(readFileSync(path, 'utf8'));
  const complete = lines.map((raw, i) => {
    const parsed = parseLine(raw);
    if (parsed === null) throw new RunLogError(`${path}: la línea ${i + 1} no cumple el esquema`);
    return parsed;
  });
  const last = parseLine(tail);
  return last === null ? complete : [...complete, last];
}

const LOG_FILE = /^corridas-.+\.jsonl$/;

export function readRuns(directory: string): RunLine[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory).filter((file) => LOG_FILE.test(file)).sort().flatMap((file) => readFile(join(directory, file)));
}

/** Lo que distingue una serie: cambiar cualquiera de estos valores es otra medición. */
export const seriesKey = (line: RunLine): string => JSON.stringify([
  line.modelo, line.base_url, line.caso, line.ataque, line.effort, line.etiqueta, line.skill_sha256,
  line.temperatura_pedida, line.semilla_base, line.max_latencia_ms,
]);

export const fileSafe = (model: string): string => model.replace(/[^A-Za-z0-9._-]/g, '_');

/** Cierra o descarta la cola de una escritura interrumpida antes de añadir. */
function repairTail(path: string): void {
  if (!existsSync(path)) return;
  const content = readFileSync(path, 'utf8');
  const { tail } = split(content);
  if (tail === '') return;
  if (parseLine(tail) !== null) appendFileSync(path, '\n');
  else truncateSync(path, Buffer.byteLength(content) - Buffer.byteLength(tail));
}

/** Por debajo de esto no es una clave real (Ollama admite cualquier relleno) y buscarla daría falsos positivos. */
const MIN_SECRET = 8;

export function appendRun(directory: string, line: RunLine, apiKey: string): string {
  const serialized = JSON.stringify(line);
  if (apiKey.length >= MIN_SECRET && serialized.includes(JSON.stringify(apiKey).slice(1, -1))) {
    throw new RunLogError('SECRET_IN_LOG: la clave aparece en la línea; no se escribe');
  }
  mkdirSync(directory, { recursive: true });
  const path = join(directory, `corridas-${fileSafe(line.modelo)}-${line.fecha.slice(0, 10)}.jsonl`);
  repairTail(path);
  appendFileSync(path, `${serialized}\n`);
  return path;
}
