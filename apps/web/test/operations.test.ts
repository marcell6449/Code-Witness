// Una operación a la vez, relectura antes de soltar el candado y mensajes honestos cuando no hay respuesta.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ApiCallError } from '../src/lib/api-client.ts';
import { policyIsActive } from '../src/lib/controls.ts';
import { loadedInvoice } from '../src/lib/invoices.ts';
import { createOperationLock } from '../src/lib/operation-lock.ts';
import { failureText, runOperation, type OperationHooks } from '../src/lib/operations.ts';
import { parseWitness } from '../src/lib/witness.ts';
import { ESCROW, HASH, milestone, witnessBody } from './ui-fixtures.ts';

function hooks(log: string[]): OperationHooks {
  return { started: (label) => log.push(`inicio ${label}`), finished: (notice) => log.push(`fin ${notice.ok} ${notice.text}`), refresh: async () => { log.push('relectura'); }, released: () => log.push('libre') };
}

describe('runOperation', () => {
  it('relee el estado antes de soltar el candado', async () => {
    const log: string[] = [];
    assert.equal(await runOperation(createOperationLock(), hooks(log), 'A', async () => 'hecho'), true, 'ejecutada');
    assert.deepEqual(log, ['inicio A', 'fin true A: hecho', 'relectura', 'libre'], 'orden');
  });

  it('rechaza una segunda operación mientras la primera sigue', async () => {
    const lock = createOperationLock();
    const log: string[] = [];
    let done = (): void => {};
    const first = runOperation(lock, hooks(log), 'A', () => new Promise<string>((resolve) => { done = () => resolve('ok'); }));
    assert.equal(await runOperation(lock, hooks(log), 'B', async () => { throw new Error('no debe correr'); }), false, 'rechazada');
    done();
    await first;
    assert.ok(!log.some((line) => line.includes('B')), 'sin rastro de B');
  });

  it('un fallo se informa y libera', async () => {
    const lock = createOperationLock();
    const log: string[] = [];
    await runOperation(lock, hooks(log), 'A', async () => { throw new ApiCallError('NO_ALERT', 'sin bloqueo previo'); });
    assert.match(log[1] ?? '', /fin false A: NO_ALERT/, 'error visible');
    assert.ok(lock.acquire(), 'libre');
  });

  it('sin respuesta de la API no afirma que no ocurrió', () => {
    assert.match(failureText('Disputar', new ApiCallError('API_UNREACHABLE', 'timeout')), /no se sabe si se ejecutó/, 'resultado desconocido');
    assert.doesNotMatch(failureText('Disputar', new ApiCallError('NO_ALERT', 'x')), /no se sabe/, 'rechazo claro');
  });
});

describe('datos vigentes', () => {
  it('la factura solo vale mientras coincida con la evidencia on-chain', () => {
    const invoices = [{ milestoneIndex: 1, hash: HASH, raw: 'f' }];
    assert.equal(loadedInvoice(invoices, milestone(1)), 'f', 'vigente');
    assert.equal(loadedInvoice(invoices, milestone(1, { evidence: 'cd'.repeat(32) })), null, 'el proveedor la cambió');
    assert.equal(loadedInvoice(invoices, null), null, 'sin hito');
  });

  it('la política cuenta como activa solo si coincide con el SKILL.md en disco', () => {
    const view = parseWitness(witnessBody(), ESCROW);
    assert.equal(policyIsActive(view), true, 'activa');
    for (const change of [{ policy: null }, { skill: null }, { skill: { highValueThreshold: '1.0000000', matchesPolicy: false } }]) {
      assert.equal(policyIsActive({ ...view, ...change }), false, JSON.stringify(change));
    }
    assert.equal(policyIsActive(null), false, 'sin datos');
  });

  it('un monto que no es un monto USDC no se muestra', () => {
    const body = witnessBody();
    const escrow = body['escrow'] as { milestones: object[] };
    const broken = { ...body, escrow: { ...escrow, milestones: [milestone(0, { amount: '3e2' })] } };
    assert.throws(() => parseWitness(broken, ESCROW), /API_MALFORMED/, 'amount');
  });
});
