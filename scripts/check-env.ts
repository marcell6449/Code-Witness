// Verifica variables de .env (sin mostrar valores) y que lo sensible esté ignorado por git.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (file: string): Map<string, string> =>
  new Map(readFileSync(root + file, 'utf8').split(/\r?\n/).flatMap((line) => {
    const match = /^([A-Z_]+)=(.*)$/.exec(line);
    return match ? [[match[1]!, match[2]!] as [string, string]] : [];
  }));

let ok = true;
for (const path of ['.env', 'keys/testnet.json', 'docs-cache/x', 'apps/api/.env', 'scripts/.env', 'packages/db/.env', 'apps/web/.env.local']) {
  try {
    execFileSync('git', ['check-ignore', '-q', path], { cwd: root });
  } catch {
    ok = false;
    console.error('NO ignorado por git:', path);
  }
}
if (!existsSync(root + '.env')) {
  ok = false;
  console.error('Falta .env (copia .env.example)');
} else {
  const env = read('.env');
  for (const name of read('.env.example').keys()) {
    if (env.get(name)) continue;
    if (name === 'CAVOS_API_KEY') console.warn('opcional vacía:', name);
    else {
      ok = false;
      console.error('vacía:', name);
    }
  }
}
console.log(ok ? 'entorno correcto' : 'entorno incompleto');
process.exit(ok ? 0 : 1);
