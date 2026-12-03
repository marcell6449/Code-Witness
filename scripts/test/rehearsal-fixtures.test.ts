// Los XDR grabados por `pnpm rehearsal --fixtures` son transacciones reales de Trustless Work, sin firmas,
// de una sola invocación y dirigidas al escrow del ensayo (salvo el deploy, que llama a la fábrica).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { Address, Networks, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';

const DIR = new URL('../../packages/core/test/fixtures/rehearsal/', import.meta.url);
const run = JSON.parse(readFileSync(new URL('run.json', DIR), 'utf8')) as { contractId: string; steps: { step: string; hash: string; status: string }[] };
const EXPECTED_STEPS = [
  'deploy', 'fund', 'change-milestone-status', 'approve-and-release-1', 'dispute-milestones', 'resolve-dispute', 'approve-milestones-3', 'approve-and-release-3',
];

function decode(step: string): Transaction {
  const tx = TransactionBuilder.fromXDR(readFileSync(new URL(`${step}.xdr`, DIR), 'utf8').trim(), Networks.TESTNET);
  if (!(tx instanceof Transaction)) throw new Error(`${step}: no es una Transaction v1`);
  return tx;
}

function target(tx: Transaction): string {
  const [operation] = tx.operations;
  if (operation?.type !== 'invokeHostFunction') throw new Error('no es invokeHostFunction');
  return Address.fromScAddress(operation.func.invokeContract().contractAddress()).toString();
}

describe('fixtures del ensayo', () => {
  it('registra los 8 pasos del ciclo confirmados', () => {
    assert.deepEqual(run.steps.map((s) => `${s.step}:${s.status}`), EXPECTED_STEPS.map((s) => `${s}:SUCCESS`), 'ciclo completo con disputa y 2/2');
  });

  it('cada XDR es una sola invocación sin firmas', () => {
    const shapes = EXPECTED_STEPS.map((step) => decode(step)).map((tx) => `${tx.signatures.length}/${tx.operations.length}`);
    assert.deepEqual(shapes, EXPECTED_STEPS.map(() => '0/1'), 'unsignedXdr tal como lo devolvió TW');
  });

  it('todos menos el deploy invocan al escrow del ensayo', () => {
    const targets = EXPECTED_STEPS.slice(1).map((step) => target(decode(step)));
    assert.deepEqual(targets, EXPECTED_STEPS.slice(1).map(() => run.contractId), 'contractId de run.json');
  });
});
