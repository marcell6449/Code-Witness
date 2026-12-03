// Argumentos de scripts/agent-run-fake.ts. Sin --confirmo-testnet no se hace nada.
import { parseArgs } from 'node:util';
import { StrKey } from '@stellar/stellar-sdk';

export const USAGE = 'uso: tsx scripts/agent-run-fake.ts --escrow C… --milestone 0-4 --invoice <archivo> --confirmo-testnet';

export class AgentRunArgsError extends Error {
  constructor(readonly code: 'INVALID_ARGS' | 'CONFIRMATION_REQUIRED', message: string) {
    super(`${message}\n${USAGE}`);
  }
}

export interface AgentRunArgs { escrowId: string; milestoneIndex: number; invoiceFile: string }

const OPTIONS = { escrow: { type: 'string' }, milestone: { type: 'string' }, invoice: { type: 'string' }, 'confirmo-testnet': { type: 'boolean' } } as const;

function readValues(argv: string[]) {
  try {
    return parseArgs({ args: argv, options: OPTIONS, strict: true }).values;
  } catch (error) {
    throw new AgentRunArgsError('INVALID_ARGS', error instanceof Error ? error.message : 'argumentos no válidos');
  }
}

export function parseAgentRunArgs(argv: string[]): AgentRunArgs {
  const values = readValues(argv);
  const { escrow, milestone, invoice } = values;
  if (escrow === undefined || !StrKey.isValidContract(escrow)) throw new AgentRunArgsError('INVALID_ARGS', '--escrow debe ser un contrato C…');
  if (milestone === undefined || !/^[0-4]$/.test(milestone)) throw new AgentRunArgsError('INVALID_ARGS', '--milestone debe ser 0 a 4');
  if (invoice === undefined || invoice === '') throw new AgentRunArgsError('INVALID_ARGS', 'falta --invoice');
  if (values['confirmo-testnet'] !== true) {
    throw new AgentRunArgsError('CONFIRMATION_REQUIRED', 'esta corrida usa la compuerta real: si aprueba, PAGA el hito en testnet');
  }
  return { escrowId: escrow, milestoneIndex: Number(milestone), invoiceFile: invoice };
}
