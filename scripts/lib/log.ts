// Log estructurado de los scripts: una línea JSON por evento con id de corrida. Nunca recibe secretos.
import { randomUUID } from 'node:crypto';

export type LogLevel = 'info' | 'warn' | 'error';
export type Logger = (level: LogLevel, code: string, fields?: Record<string, string | number | boolean>) => void;

export function createLogger(script: string, runId: string = randomUUID(), write: (line: string) => void = console.log): Logger {
  return (level, code, fields = {}) => write(JSON.stringify({ at: new Date().toISOString(), runId, script, level, code, ...fields }));
}
