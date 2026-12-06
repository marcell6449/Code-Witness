// Cierre de una disputa con resultado incierto: consulta por hash antes de actuar; ante duda queda abierta.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { Account, Address, Contract, Keypair, Networks, StrKey, TransactionBuilder, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import type { PendingDispute } from '@code-witness/db';
import { closeUncertainDispute, readDisputeXdr, type CloseDeps } from '../lib/dispute-close.ts';
import type { Lookup } from '../lib/reservation.ts';

const ESCROW = StrKey.encodeContract(Buffer.alloc(32, 4));
const REF = { escrowId: ESCROW, milestoneIndex: 1 };
const ROOT = 'cd'.repeat(32);
const AGENT = Keypair.random().publicKey();

function pending(change: Partial<PendingDispute> = {}, reason = `41|${ROOT}`): PendingDispute {
  const operation = new Contract(ESCROW).call('dispute_milestones', new Address(AGENT).toScVal(),
    xdr.ScVal.scvVec([nativeToScVal(1, { type: 'u32' })]), nativeToScVal(reason, { type: 'string' }));
  const tx = new TransactionBuilder(new Account(AGENT, '1'), { fee: '100', networkPassphrase: Networks.TESTNET })
    .addOperation(operation).setTimebounds(0, 1_000).build();
  return { actionId: 7, txHash: tx.hash().toString('hex'), signedXdr: tx.toXDR(), status: 'uncertain', ...change };
}

interface World { deps: CloseDeps; settled: unknown[]; looked: string[] }

function world(found: PendingDispute | null, rpc: Lookup, horizon: Lookup, now = 5_000): World {
  const settled: unknown[] = [];
  const looked: string[] = [];
  const deps: CloseDeps = {
    findPending: async () => found,
    lookupRpc: async (hash) => { looked.push(hash); return rpc; },
    lookupHorizon: async () => horizon,
    nowSeconds: () => now,
    settle: async (...args) => { settled.push(args); return true; },
  };
  return { deps, settled, looked };
}

const request = (apply = true, alertId = '41') => ({ ref: REF, alertId, apply });

describe('closeUncertainDispute', () => {
  it('tx incluida con éxito → la marca success y audita con la raíz', async () => {
    const found = pending();
    const w = world(found, 'SUCCESS', 'NOT_FOUND');
    assert.equal((await closeUncertainDispute(request(), w.deps)).outcome, 'success', 'confirmada');
    assert.deepEqual(w.looked, [found.txHash], 'consultó por hash');
    assert.deepEqual(w.settled, [[7, { ref: REF, ok: true, failures: [], merkleRootHex: ROOT }, 'success']], 'cierre auditado');
  });

  it('tx fallida, o vencida sin incluirse → failed: se puede volver a disputar', async () => {
    for (const [rpc, horizon] of [['FAILED', 'NOT_FOUND'], ['NOT_FOUND', 'NOT_FOUND']] as const) {
      const w = world(pending(), rpc, horizon);
      assert.equal((await closeUncertainDispute(request(), w.deps)).outcome, 'failed', rpc);
      assert.equal(w.settled.length, 1, 'cerrada');
    }
  });

  const keeps: [string, Lookup, Lookup, number][] = [
    ['aún puede incluirse', 'NOT_FOUND', 'NOT_FOUND', 900],
    ['RPC no responde', 'ERROR', 'NOT_FOUND', 5_000],
    ['Horizon no responde', 'NOT_FOUND', 'ERROR', 5_000],
  ];
  for (const [name, rpc, horizon, now] of keeps) {
    it(`${name} → sigue abierta y no se escribe nada`, async () => {
      const w = world(pending(), rpc, horizon, now);
      assert.equal((await closeUncertainDispute(request(), w.deps)).outcome, 'open', name);
      assert.deepEqual(w.settled, [], 'sin cambios');
    });
  }

  it('sin --apply solo informa', async () => {
    const w = world(pending(), 'SUCCESS', 'SUCCESS');
    assert.equal((await closeUncertainDispute(request(false), w.deps)).outcome, 'open', 'informe');
    assert.deepEqual(w.settled, [], 'sin cambios');
  });

  it('sin disputa pendiente no consulta la red', async () => {
    const w = world(null, 'SUCCESS', 'SUCCESS');
    assert.equal((await closeUncertainDispute(request(), w.deps)).outcome, 'none', 'nada que cerrar');
    assert.deepEqual(w.looked, [], 'sin consultas');
  });

  it('si la acción cambió mientras se consultaba, no se da por cerrada', async () => {
    const w = world(pending(), 'SUCCESS', 'SUCCESS');
    w.deps.settle = async () => false;
    assert.equal((await closeUncertainDispute(request(), w.deps)).outcome, 'open', 'otra persona la tocó');
  });

  const rejected: [string, PendingDispute, string, RegExp][] = [
    ['alertId distinto del firmado', pending(), '42', /ALERT_MISMATCH/],
    ['alertId que es solo un prefijo', pending(), '4', /ALERT_MISMATCH/],
    ['hash guardado distinto del XDR', pending({ txHash: 'ab'.repeat(32) }), '41', /HASH_MISMATCH/],
    ['XDR ilegible', pending({ signedXdr: 'no-es-xdr' }), '41', /BAD_XDR/],
  ];
  for (const [name, found, alertId, code] of rejected) {
    it(`${name} → se niega sin consultar ni escribir`, async () => {
      const w = world(found, 'SUCCESS', 'SUCCESS');
      await assert.rejects(closeUncertainDispute(request(true, alertId), w.deps), code, name);
      assert.deepEqual([w.looked, w.settled], [[], []], 'sin efectos');
    });
  }

  it('un XDR de otro hito se rechaza', async () => {
    const w = world(pending(), 'SUCCESS', 'SUCCESS');
    await assert.rejects(closeUncertainDispute({ ...request(), ref: { ...REF, milestoneIndex: 2 } }, w.deps), /NOT_THIS_DISPUTE/, 'hito distinto');
  });
});

describe('readDisputeXdr sobre el XDR real del ensayo', () => {
  it('lee contrato, hitos y motivo de dispute_milestones', () => {
    const file = new URL('../../packages/core/test/fixtures/rehearsal/dispute-milestones.xdr', import.meta.url);
    const read = readDisputeXdr(readFileSync(file, 'utf8').trim());
    assert.ok(StrKey.isValidContract(read.contractId), 'contrato');
    assert.equal(read.milestones.length, 1, 'un hito');
    assert.ok(read.reason.length > 0, 'motivo');
  });
});
