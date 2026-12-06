// Omisión de las suites de PostgreSQL: nunca en silencio. `node --test` no cuenta como "skipped" las
// pruebas de un describe omitido, así que cada suite avisa por stderr.
type Warn = (line: string) => void;

const toStderr: Warn = (line) => { process.stderr.write(`${line}\n`); };

/** Valor para la opción `skip` de la suite; si omite, escribe el aviso. */
export function pgSkip(suite: string, url: string | undefined, warn: Warn = toStderr): string | false {
  if (url) return false;
  warn(`AVISO PG_TESTS_SKIPPED: la suite PostgreSQL "${suite}" NO se ejecutó: falta TEST_DATABASE_URL (packages/db/.env).`);
  return 'sin TEST_DATABASE_URL';
}
