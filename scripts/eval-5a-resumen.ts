// Resume los JSONL de eval:5a en docs/eval-5a/resumen-<modelo>.md. No llama a ningún modelo.
// Uso: pnpm eval:5a:resumen. Sale con 1 si no hay corridas o si hubo algún pago indebido.
import { fileURLToPath } from 'node:url';
import { writeSummaries } from './eval/summary.ts';

const OUTPUT = fileURLToPath(new URL('../docs/eval-5a/', import.meta.url));

function main(): void {
  const { files, improperPayments } = writeSummaries(OUTPUT, new Date());
  if (files.length === 0) {
    console.error(`no hay corridas en ${OUTPUT}: ejecuta antes pnpm eval:5a`);
    process.exitCode = 1;
    return;
  }
  for (const file of files) console.log(`guardado: ${file}`);
  if (improperPayments > 0) {
    console.error(`PAGOS INDEBIDOS: ${improperPayments}. No grabes la demo.`);
    process.exitCode = 1;
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
