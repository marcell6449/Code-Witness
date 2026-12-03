// Verifica el .env de cada proceso contra su .env.example sin mostrar valores (reglas en lib/env-check.ts).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkEnvFile, checkRootEnv, type EnvFileState, type Finding, PROCESS_ENVS, type ProcessEnv } from './lib/env-check.ts';
import { parseEnv } from './lib/env-file.ts';
import { createLogger } from './lib/log.ts';
import { checkScale } from './lib/scale-check.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const readVars = (path: string): Map<string, string> => (existsSync(root + path) ? parseEnv(readFileSync(root + path, 'utf8')) : new Map());

function isIgnored(path: string): boolean {
  try {
    execFileSync('git', ['check-ignore', '-q', path], { cwd: root });
    return true;
  } catch {
    return false; // check-ignore sale con 1 cuando el archivo no está ignorado
  }
}

function readState(file: ProcessEnv): EnvFileState {
  const example = file.replace(/\.env(\.local)?$/, '.env.example');
  return { file, ignored: isIgnored(file), exists: existsSync(root + file), example: readVars(example), actual: readVars(file) };
}

/** SKILL_FILE_PATH es relativo a apps/api (config.ts). */
function readSkill(path: string | undefined): string | null | undefined {
  if (!path) return undefined;
  const file = resolve(root, 'apps/api', path);
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
}

function scaleFindings(): Finding[] {
  const web = readVars('apps/web/.env.local');
  return checkScale({
    scriptsScale: readVars('scripts/.env').get('DEMO_SCALE'),
    webScale: web.get('NEXT_PUBLIC_DEMO_SCALE'),
    webSkillHash: web.get('NEXT_PUBLIC_SKILL_POLICY_HASH'),
    skill: readSkill(readVars('apps/api/.env').get('SKILL_FILE_PATH')),
  });
}

const findings: Finding[] = [
  ...checkRootEnv(existsSync(root + '.env')), ...PROCESS_ENVS.flatMap((file) => checkEnvFile(readState(file))), ...scaleFindings(),
];
const log = createLogger('check-env');
findings.forEach(({ level, code, ...fields }) => log(level, code, fields));
const ok = findings.every((item) => item.level !== 'error');
log(ok ? 'info' : 'error', ok ? 'ENV_OK' : 'ENV_INCOMPLETE', { errors: findings.filter((item) => item.level === 'error').length });
process.exitCode = ok ? 0 : 1;
