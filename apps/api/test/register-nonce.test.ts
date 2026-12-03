// POST /api/milestones/register-nonce: evidence on-chain, nonce de 32 bytes y segundo nonce 409.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { StrKey } from '@stellar/stellar-sdk';
import type { MilestoneRef } from '@code-witness/core';
import { buildServer } from '../src/server.ts';
import { nonceRoutes } from '../src/witness/nonce-routes.ts';
import type { RegisterNonceDeps } from '../src/witness/register-nonce.ts';

const ESCROW = StrKey.encodeContract(Buffer.alloc(32, 5));
const EVIDENCE = 'cd'.repeat(32);

function setup(evidence: string | null | Error = EVIDENCE) {
  const nonces = new Map<string, { nonce: string; invoiceHash: string }>();
  const deps: RegisterNonceDeps = {
    readEvidence: async () => { if (evidence instanceof Error) throw evidence; return evidence; },
    insertNonce: async (ref: MilestoneRef, nonce, invoiceHash) => {
      const key = `${ref.escrowId}:${ref.milestoneIndex}`;
      if (nonces.has(key)) return false;
      nonces.set(key, { nonce: Buffer.from(nonce).toString('hex'), invoiceHash: Buffer.from(invoiceHash).toString('hex') });
      return true;
    },
    randomBytes: (size) => new Uint8Array(size).fill(nonces.size + 1),
  };
  return { nonces, post: async (body: unknown) => {
    const app = await buildServer({ routes: [nonceRoutes(deps)], logger: false });
    const response = await app.inject({ method: 'POST', url: '/api/milestones/register-nonce', payload: body as Record<string, unknown> });
    await app.close();
    return { status: response.statusCode, body: response.json() as Record<string, unknown> };
  } };
}

describe('POST /api/milestones/register-nonce', () => {
  it('registra el nonce con el invoiceHash de evidence on-chain', async () => {
    const { post, nonces } = setup();
    const { status, body } = await post({ escrowId: ESCROW, milestoneIndex: 1 });
    assert.equal(status, 200);
    assert.deepEqual(body, { nonce: '01'.repeat(32), invoiceHash: EVIDENCE });
    assert.deepEqual(nonces.get(`${ESCROW}:1`), { nonce: '01'.repeat(32), invoiceHash: EVIDENCE }, 'guardado');
  });

  it('responde 409 al segundo nonce del mismo hito', async () => {
    const { post } = setup();
    await post({ escrowId: ESCROW, milestoneIndex: 1 });
    const second = await post({ escrowId: ESCROW, milestoneIndex: 1 });
    assert.equal(second.status, 409);
    assert.deepEqual(second.body, { error: { code: 'NONCE_EXISTS', message: 'el hito ya tiene una factura registrada' } });
  });

  it('responde 409 si evidence no es un hash de factura', async () => {
    assert.equal((await setup('').post({ escrowId: ESCROW, milestoneIndex: 0 })).body.error !== undefined, true);
    assert.equal((await setup('nota').post({ escrowId: ESCROW, milestoneIndex: 0 })).status, 409);
  });

  it('responde 404 si el hito no existe y 502 si el escrow no se puede leer', async () => {
    assert.equal((await setup(null).post({ escrowId: ESCROW, milestoneIndex: 3 })).status, 404);
    assert.equal((await setup(new Error('TW caído')).post({ escrowId: ESCROW, milestoneIndex: 0 })).status, 502);
  });

  it('rechaza un cuerpo con campos extra', async () => {
    assert.equal((await setup().post({ escrowId: ESCROW, milestoneIndex: 0, invoiceHash: EVIDENCE })).status, 400);
  });
});
