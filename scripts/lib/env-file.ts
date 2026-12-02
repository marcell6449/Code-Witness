// Lectura y escritura de archivos .env con las mismas reglas que process.loadEnvFile:
// comentario tras " #" en valores sin comillas, comillas simples o dobles respetadas.

const LINE = /^([A-Z][A-Z0-9_]*)=(.*)$/;
const INLINE_COMMENT = /\s+#.*$/;
const QUOTED = /^(["'])(.*)\1/;

interface ParsedLine { name: string; value: string; comment: string }

function parseLine(line: string): ParsedLine | null {
  const match = LINE.exec(line);
  if (!match) return null;
  const [, name = '', raw = ''] = match;
  const quoted = QUOTED.exec(raw.trim());
  if (quoted) return { name, value: quoted[2] ?? '', comment: '' };
  const comment = INLINE_COMMENT.exec(raw)?.[0].trim() ?? '';
  return { name, value: raw.replace(INLINE_COMMENT, '').trim(), comment };
}

/** Variables declaradas en el texto, en orden, con su valor (vacío si no tiene). */
export function parseEnv(text: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const parsed = parseLine(line);
    if (parsed) result.set(parsed.name, parsed.value);
  }
  return result;
}

/**
 * Completa en el texto las variables de `values`. Sin `force` solo escribe las vacías.
 * Conserva el comentario de la línea. Una variable que el texto no declara se agrega al final.
 */
export function fillEnv(text: string, values: ReadonlyMap<string, string>, force: boolean): string {
  const pending = new Map(values);
  const lines = text.split(/\r?\n/).map((line) => {
    const parsed = parseLine(line);
    const next = parsed ? pending.get(parsed.name) : undefined;
    if (!parsed || next === undefined) return line;
    pending.delete(parsed.name);
    if (parsed.value && !force) return line;
    return `${parsed.name}=${next}${parsed.comment ? `   ${parsed.comment}` : ''}`;
  });
  const appended = [...pending].map(([name, value]) => `${name}=${value}`);
  return [...lines.filter((line, i) => line !== '' || i < lines.length - 1), ...appended, ''].join('\n');
}
