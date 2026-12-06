// Nonces y recibos contra PostgreSQL real. Sin TEST_DATABASE_URL se omite.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { receiptPayload, signAntifraudReceipt } from '@code-witness/core';
import type pg from 'pg';
import { createPool, findNonce, insertNonce, insertReceipt, invoiceUsedElsewhere } from '../src/index.ts';
import { createEscrowTracker } from './pg-cleanup.ts';
import { pgSkip } from './pg-env.ts';

const url = process.env.TEST_DATABASE_URL;
const escrows = createEscrowTracker(url);

describe('nonces y recibos en PostgreSQL', { skip: pgSkip('nonces y recibos en PostgreSQL', url) }, () => {
  let pool: pg.Pool;
  const ref = { escrowId: escrows.next(), milestoneIndex: 1 };
  const invoiceHash = new Uint8Array(randomBytes(32));
  before(() => { pool = createPool(url ?? ''); });
  after(async () => { await escrows.cleanup(); await pool.end(); });

  it('un nonce por hito: el segundo no se inserta', async () => {
    assert.equal(await insertNonce(pool, ref, new Uint8Array(randomBytes(32)), invoiceHash), true, 'primero');
    assert.equal(await insertNonce(pool, ref, new Uint8Array(randomBytes(32)), invoiceHash), false, 'segundo');
    assert.deepEqual((await findNonce(pool, ref))?.invoiceHash, invoiceHash, 'invoice_hash guardado');
  });

  it('detecta la misma factura en otro hito', async () => {
    const other = { ...ref, milestoneIndex: 2 };
    assert.equal(await invoiceUsedElsewhere(pool, other, invoiceHash), true, 'usada en el hito 1');
    assert.equal(await invoiceUsedElsewhere(pool, ref, invoiceHash), false, 'el propio hito no cuenta');
  });

  it('guarda un recibo firmado completo', async () => {
    const payload = receiptPayload({
      type: 'antifraud', ...ref, receiver: Keypair.random().publicKey(), amount: '3.0000000', invoiceHash: Buffer.from(invoiceHash).toString('hex'),
      milestoneNonce: 'aa'.repeat(32), skillPolicyHash: 'bb'.repeat(32), result: 'approved',
    }, new Date());
    const stored = await insertReceipt(pool, signAntifraudReceipt(payload, Keypair.random(), new Uint8Array(randomBytes(32))));
    const { rows } = await pool.query<{ payload: unknown }>('SELECT payload FROM execution_receipts WHERE id = $1', [stored.id]);
    assert.deepEqual(rows[0]?.payload, payload, 'payload JSONB');
  });
});
