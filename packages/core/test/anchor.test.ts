// anchorNow (§9): mutex, lote pending primero, tx_hash y XDR guardados antes de enviar, reenvío solo si falló o venció.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Account, Asset, Keypair, Memo, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { createAnchorer, sha256, type AnchorBatch, type AnchorChain, type AnchorStore, type AnchorTxStatus } from '../src/index.ts';

const NOW = 1_800_000_000;
const ROOT = sha256(Uint8Array.of(1));

function envelope(maxTime: number): string {
  const tx = new TransactionBuilder(new Account(Keypair.random().publicKey(), '1'), { fee: '100', networkPassphrase: Networks.TESTNET, timebounds: { minTime: 0, maxTime } })
    .addOperation(Operation.payment({ destination: Keypair.random().publicKey(), asset: Asset.native(), amount: '0.0000001' }))
    .addMemo(Memo.hash(Buffer.from(ROOT)))
    .build();
  return tx.toXDR();
}

interface Setup { pending?: AnchorBatch | null; fresh?: AnchorBatch[]; statuses?: AnchorTxStatus[] }

function setup(options: Setup = {}) {
  const log: string[] = [];
  let pending = options.pending ?? null;
  const fresh = [...(options.fresh ?? [])];
  const statuses = [...(options.statuses ?? [])];
  let builds = 0;
  const store: AnchorStore = {
    pendingBatch: async () => { log.push('pending?'); return pending; },
    createBatch: async () => { log.push('create'); return fresh.shift() ?? null; },
    saveSubmission: async (id, txHash) => { log.push(`save ${id} ${txHash}`); },
    confirm: async (id, ledger) => { log.push(`confirm ${id} ${ledger}`); pending = null; },
    recordError: async (id) => { log.push(`error ${id}`); },
  };
  const chain: AnchorChain = {
    build: async (root) => { builds += 1; log.push(`build ${Buffer.from(root).toString('hex').slice(0, 6)}`); return { txHash: `tx${builds}`, envelopeXdr: envelope(NOW + 60) }; },
    send: async () => { log.push('send'); },
    status: async (txHash) => { log.push(`status ${txHash}`); return statuses.shift() ?? { status: 'NOT_FOUND' }; },
  };
  const anchorer = createAnchorer({ store, chain, nowSeconds: () => NOW, sleep: async () => undefined, confirmTimeoutMs: 3, pollMs: 1 });
  return { log, anchorer };
}

const batch = (id: number, extra: Partial<AnchorBatch> = {}): AnchorBatch => ({ id, merkleRoot: ROOT, treeSize: 2, txHash: null, envelopeXdr: null, ...extra });
const rootPrefix = Buffer.from(ROOT).toString('hex').slice(0, 6);

describe('anchorNow', () => {
  it('sin filas pendientes no ancla nada', async () => {
    assert.deepEqual(await setup().anchorer.anchorNow(), { status: 'nothing_to_anchor' });
  });

  it('guarda tx_hash y XDR antes de enviar y confirma', async () => {
    const { log, anchorer } = setup({ fresh: [batch(1)], statuses: [{ status: 'SUCCESS', ledger: 50 }] });
    const result = await anchorer.anchorNow();
    assert.deepEqual(result, { status: 'confirmed', merkleRoot: Buffer.from(ROOT).toString('hex'), txHash: 'tx1' });
    assert.deepEqual(log, ['pending?', 'create', `build ${rootPrefix}`, 'save 1 tx1', 'send', 'status tx1', 'confirm 1 50'], 'orden');
  });

  it('resuelve primero un lote pending ya incluido y luego crea el siguiente', async () => {
    const pending = batch(1, { txHash: 'old', envelopeXdr: envelope(NOW + 30) });
    const run = setup({ pending, fresh: [batch(2)], statuses: [{ status: 'SUCCESS', ledger: 7 }, { status: 'SUCCESS', ledger: 8 }] });
    const result = await run.anchorer.anchorNow();
    assert.equal(result.status, 'confirmed', 'segundo lote confirmado');
    assert.deepEqual(run.log.slice(0, 4), ['pending?', 'status old', 'confirm 1 7', 'create'], 'pending primero');
  });

  it('reenvía el mismo merkle_root si la tx del pending falló', async () => {
    const pending = batch(1, { txHash: 'old', envelopeXdr: envelope(NOW + 30) });
    const { log, anchorer } = setup({ pending, statuses: [{ status: 'FAILED' }, { status: 'SUCCESS', ledger: 9 }] });
    assert.equal((await anchorer.anchorNow()).status, 'confirmed');
    assert.deepEqual(log.slice(1, 5), ['status old', `build ${rootPrefix}`, 'save 1 tx1', 'send'], 'nuevo sobre, mismo root');
  });

  it('reenvía el mismo merkle_root si el pending venció sin incluirse', async () => {
    const pending = batch(1, { txHash: 'old', envelopeXdr: envelope(NOW - 1) });
    const { log, anchorer } = setup({ pending, statuses: [{ status: 'NOT_FOUND' }, { status: 'SUCCESS', ledger: 9 }] });
    await anchorer.anchorNow();
    assert.ok(log.includes(`build ${rootPrefix}`), 'se reconstruye la tx');
  });

  it('no reconstruye un pending vigente: reenvía el mismo sobre', async () => {
    const pending = batch(1, { txHash: 'old', envelopeXdr: envelope(NOW + 30) });
    const { log, anchorer } = setup({ pending, statuses: [{ status: 'NOT_FOUND' }, { status: 'SUCCESS', ledger: 9 }] });
    assert.equal((await anchorer.anchorNow()).status, 'confirmed');
    assert.ok(!log.some((line) => line.startsWith('build')), 'sin nueva tx');
    assert.deepEqual(log.slice(1, 4), ['status old', 'send', 'status old'], 'mismo sobre');
  });

  it('un pending sin tx guardada se envía', async () => {
    const { log, anchorer } = setup({ pending: batch(3), statuses: [{ status: 'SUCCESS', ledger: 1 }] });
    await anchorer.anchorNow();
    assert.deepEqual(log.slice(1, 3), [`build ${rootPrefix}`, 'save 3 tx1'], 'se construye y guarda');
  });

  it('sin confirmación a tiempo el lote queda pending', async () => {
    const result = await setup({ fresh: [batch(1)] }).anchorer.anchorNow();
    assert.equal(result.status === 'failed' && result.code, 'ANCHOR_UNCONFIRMED');
  });

  it('una tx FAILED se registra y no se marca confirmed', async () => {
    const { log, anchorer } = setup({ fresh: [batch(1)], statuses: [{ status: 'FAILED' }] });
    const result = await anchorer.anchorNow();
    assert.equal(result.status === 'failed' && result.code, 'ANCHOR_TX_FAILED');
    assert.ok(log.includes('error 1') && !log.some((line) => line.startsWith('confirm')), 'error guardado');
  });

  it('las llamadas concurrentes se serializan', async () => {
    const { log, anchorer } = setup({ fresh: [batch(1), batch(2)], statuses: [{ status: 'SUCCESS', ledger: 1 }, { status: 'SUCCESS', ledger: 2 }] });
    await Promise.all([anchorer.anchorNow(), anchorer.anchorNow()]);
    const creates = log.map((line, index) => (line === 'create' ? index : -1)).filter((index) => index >= 0);
    const firstConfirm = log.indexOf('confirm 1 1');
    assert.ok(creates.length === 2 && firstConfirm < (creates[1] ?? 0), 'el segundo lote empieza tras confirmar el primero');
  });

  it('un error inesperado devuelve ANCHOR_ERROR sin lanzar', async () => {
    const broken = createAnchorer({
      store: { pendingBatch: async () => { throw new Error('bd caída'); }, createBatch: async () => null, saveSubmission: async () => undefined, confirm: async () => undefined, recordError: async () => undefined },
      chain: { build: async () => ({ txHash: '', envelopeXdr: '' }), send: async () => undefined, status: async () => ({ status: 'NOT_FOUND' }) },
      nowSeconds: () => NOW, sleep: async () => undefined, confirmTimeoutMs: 1, pollMs: 1,
    });
    assert.deepEqual(await broken.anchorNow(), { status: 'failed', code: 'ANCHOR_ERROR', message: 'bd caída' });
  });
});
