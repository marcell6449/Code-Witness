// La corrida con modelo falso puede mover fondos de testnet: sin confirmación explícita no arranca.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { StrKey } from '@stellar/stellar-sdk';
import { AgentRunArgsError, parseAgentRunArgs } from '../lib/agent-run-fake-args.ts';

const ESCROW = StrKey.encodeContract(Buffer.alloc(32, 4));
const ARGS = ['--escrow', ESCROW, '--milestone', '0', '--invoice', 'f.json', '--confirmo-testnet'];

describe('agent-run-fake: argumentos', () => {
  it('lee escrow, hito y factura', () => {
    assert.deepEqual(parseAgentRunArgs(ARGS), { escrowId: ESCROW, milestoneIndex: 0, invoiceFile: 'f.json' });
  });

  for (const [label, args, code] of [
    ['sin confirmación', ARGS.slice(0, -1), 'CONFIRMATION_REQUIRED'],
    ['escrow inválido', ['--escrow', 'GABC', ...ARGS.slice(2)], 'INVALID_ARGS'],
    ['hito fuera de rango', ['--escrow', ESCROW, '--milestone', '7', '--invoice', 'f.json', '--confirmo-testnet'], 'INVALID_ARGS'],
    ['sin factura', ['--escrow', ESCROW, '--milestone', '0', '--confirmo-testnet'], 'INVALID_ARGS'],
    ['opción desconocida', [...ARGS, '--amount', '1'], 'INVALID_ARGS'],
  ] as const) {
    it(`${label} → ${code}`, () => {
      assert.throws(() => parseAgentRunArgs([...args]), (error: unknown) => error instanceof AgentRunArgsError && error.code === code);
    });
  }
});
