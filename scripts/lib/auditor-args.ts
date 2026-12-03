// Argumentos de scripts/auditor.ts. Resolver exige verificar antes: --distribute sin --verify se rechaza
// (verificar una lista vacía daría "todo correcto" y la disputa se resolvería sin prueba Merkle).
import { parseArgs } from 'node:util';
import type { Distribution } from '@code-witness/contracts';
import type { ResolveRequest } from './resolve.ts';

export interface AuditorArgs { request: ResolveRequest; verify: number[] }

const USAGE = 'uso: --escrow C... --milestone N --verify global_seq... [--distribute G...=monto]...';

function distribution(raw: string): Distribution {
  const [address, amount, ...rest] = raw.split('=');
  if (!address || !amount || rest.length > 0) throw new Error(`distribución inválida: ${raw}`);
  return { address, amount };
}

export function parseAuditorArgs(args: string[]): AuditorArgs {
  const options = { escrow: { type: 'string' }, milestone: { type: 'string' }, distribute: { type: 'string', multiple: true }, verify: { type: 'string', multiple: true } } as const;
  const { values } = parseArgs({ args, options });
  const milestoneIndex = Number(values.milestone);
  const verify = (values.verify ?? []).map(Number);
  if (!values.escrow || !values.milestone || !Number.isInteger(milestoneIndex) || !verify.every((seq) => Number.isSafeInteger(seq) && seq > 0)) {
    throw new Error(USAGE);
  }
  if (verify.length === 0) throw new Error(`falta --verify: no se resuelve ni se informa sin verificar al menos una prueba (${USAGE})`);
  return { request: { escrowId: values.escrow, milestoneIndex, distributions: (values.distribute ?? []).map(distribution) }, verify };
}
