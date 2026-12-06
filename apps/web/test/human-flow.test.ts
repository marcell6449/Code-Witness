// Aprobación humana en el navegador: challenge revisado, V9, signMessage con la clave de control, V10 y envío.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { canonicalJson } from '@code-witness/core/canonical';
import type { ApproveExpected, XdrGuard } from '@code-witness/core/xdr-types';
import { buildExpected } from '../src/lib/expected.ts';
import { prepareHuman, sendHuman, type HumanDeps } from '../src/lib/human-flow.ts';
import { RECEIPT_TTL_MS, ReviewError, type HumanContext } from '../src/lib/message-review.ts';
import { FlowError } from '../src/lib/sign-flow.ts';
import { HORIZON, fixtureConfig, fixtureTreasury, readCoreFixture, recorded } from './web-fixtures.ts';

const NOW = new Date('2026-12-05T15:00:00.000Z');
const EVIDENCE = 'ab'.repeat(32);
const APPROVE = readCoreFixture('approve.xdr');

function ctx(): HumanContext {
  const escrow = structuredClone(recorded().escrow);
  const third = escrow.milestones[2];
  if (third) third.evidence = EVIDENCE;
  return { escrowId: recorded().contractId, milestoneIndex: 2, skillPolicyHash: fixtureConfig().skillPolicyHash, escrow, now: NOW };
}

const canonical = (amount = '0.4000000') => canonicalJson({
  domain: 'codewitness:v1:receipt', type: 'human_approval', escrowId: recorded().contractId, milestoneIndex: 2, receiver: recorded().supplier,
  amount, invoiceHash: EVIDENCE, milestoneNonce: 'cd'.repeat(32), skillPolicyHash: fixtureConfig().skillPolicyHash, result: 'approved',
  issuedAt: NOW.toISOString(), expiresAt: new Date(NOW.getTime() + RECEIPT_TTL_MS).toISOString(),
});

const expected = (): ApproveExpected => {
  const e = buildExpected({ action: 'approve', milestoneIndex: 2 }, { escrow: recorded().escrow, cfg: fixtureConfig(), treasury: fixtureTreasury(), latestLedger: 1, horizonUrl: HORIZON });
  if (e.action !== 'approve') throw new Error('se esperaba approve');
  return e;
};

function deps(posted: unknown[], challengeText: string): HumanDeps {
  const guard: XdrGuard = { validateXdr: async () => ({ ok: true, summary: {} }), validateSigned: async () => ({ ok: true, summary: {} }) };
  const fetchDouble = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).includes('/challenge')) return new Response(JSON.stringify({ payload: {}, canonical: challengeText }));
    posted.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ hash: 'h', status: 'SUCCESS', receiptId: 7 }));
  }) as typeof fetch;
  return {
    guard, apiDeps: { apiUrl: 'http://localhost:4001', fetch: fetchDouble },
    api: { buildFund: async () => APPROVE, buildApprove: async () => APPROVE, sponsor: async () => ({ hash: 'x', status: 'SUCCESS' }) },
  };
}

const signer = (publicKey = recorded().treasury) => ({
  signMessage: async () => ({ signature: new Uint8Array(64).fill(1), publicKey }),
  signXdr: async (xdr: string) => xdr,
});

describe('aprobación humana en el navegador', () => {
  it('revisa, firma ambos y envía canonical, firma, clave de control y XDR', async () => {
    const posted: unknown[] = [];
    const review = await prepareHuman(expected(), ctx(), deps(posted, canonical()));
    const result = await sendHuman(review, true, signer(), deps(posted, canonical()));
    assert.equal(result.receiptId, 7);
    assert.deepEqual(posted, [{ canonical: canonical(), signature: Buffer.alloc(64, 1).toString('base64'), controlPubkey: recorded().treasury, signedXdr: APPROVE }]);
  });

  it('un challenge con otro monto no llega a firmarse', async () => {
    await assert.rejects(prepareHuman(expected(), ctx(), deps([], canonical('4.0000000'))), ReviewError);
  });

  it('sin confirmación no firma ni envía', async () => {
    const posted: unknown[] = [];
    const review = await prepareHuman(expected(), ctx(), deps(posted, canonical()));
    await assert.rejects(sendHuman(review, false, signer(), deps(posted, canonical())), (e: unknown) => e instanceof FlowError && e.layer === 'V9');
    assert.equal(posted.length, 0);
  });

  it('signMessage con otra clave no se envía', async () => {
    const posted: unknown[] = [];
    const review = await prepareHuman(expected(), ctx(), deps(posted, canonical()));
    await assert.rejects(sendHuman(review, true, signer(recorded().agent), deps(posted, canonical())), FlowError);
    assert.equal(posted.length, 0);
  });
});
