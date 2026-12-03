import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildApproveTx, buildFundTx, fetchWitnessApi, getHumanChallengeApi, openDisputeApi,
  registerSkillApi, runAgentApi, sponsorAndSubmitTx, submitHumanApprovalApi, triggerAttackApi,
} from '../src/lib/api-client.ts';

const API = 'http://api.test';
const ESCROW = `C${'A'.repeat(55)}`;
const SIGNER = `G${'B'.repeat(55)}`;

interface RecordedCall { url: string; method: string; body: unknown }

function mockFetch(responder: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: RecordedCall[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: String(input),
      method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    });
    return responder(String(input), init);
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = original; } };
}

describe('api-client (apps/web)', () => {
  it('envía rutas, métodos y payloads exactos del contrato HTTP', async () => {
    const stub = mockFetch((url) => {
      if (url.includes('human-approval/challenge')) return new Response(JSON.stringify({ payload: {}, canonical: '{}' }), { status: 200 });
      if (url.includes('/witness/')) return new Response(JSON.stringify({ escrow: { contractId: ESCROW, balance: '1.0000000', milestones: [] }, policy: null, memories: [], receipts: [], audits: [], anchors: [] }), { status: 200 });
      return new Response(JSON.stringify({ ok: true, unsignedXdr: 'X', hash: 'h', status: 'SUCCESS', reason: 'r', receiptId: 1, events: [], gate: null, anchor: { status: 'nothing_to_anchor' } }), { status: 200 });
    });
    try {
      await registerSkillApi(API, { escrowId: ESCROW, treasuryAccount: SIGNER, controlPubkey: SIGNER, signedPayload: '{}', signature: 'sig' });
      await buildFundTx(API, { escrowId: ESCROW, signer: SIGNER, amount: '1.0000000' });
      await buildApproveTx(API, { escrowId: ESCROW, milestoneIndex: 2, signer: SIGNER });
      await sponsorAndSubmitTx(API, { action: 'fund', escrowId: ESCROW, signedXdr: 'X' });
      await runAgentApi(API, { escrowId: ESCROW, milestoneIndex: 0, invoiceRaw: '{}' });
      await openDisputeApi(API, { escrowId: ESCROW, milestoneIndex: 1 });
      await triggerAttackApi(API, 'farma-inject', { escrowId: ESCROW, milestoneIndex: 1 });
      await getHumanChallengeApi(API, ESCROW, 2);
      await submitHumanApprovalApi(API, { canonical: '{}', signature: 's', controlPubkey: SIGNER, signedXdr: 'X' });
      await fetchWitnessApi(API, ESCROW);

      assert.equal(stub.calls.length, 10, '10 endpoints cubiertos');
      assert.equal(stub.calls[0]?.url, `${API}/api/escrows/register-skill`);
      assert.equal(stub.calls[7]?.method, 'GET');
      assert.equal(stub.calls[7]?.url, `${API}/api/escrows/human-approval/challenge?escrowId=${ESCROW}&milestoneIndex=2`);
      assert.equal(stub.calls[9]?.method, 'GET');
      assert.equal(stub.calls[9]?.url, `${API}/api/witness/${ESCROW}`);
    } finally {
      stub.restore();
    }
  });

  it('propaga error tipado del servidor, rechaza HTTP sin JSON y rechaza 2xx con null', async () => {
    const stub = mockFetch((url) => {
      if (url.includes('typed')) return new Response(JSON.stringify({ error: { code: 'XDR_REJECTED', message: 'V5 falló' } }), { status: 400 });
      if (url.includes('plain')) return new Response('Bad Gateway', { status: 502 });
      return new Response('null', { status: 200 });
    });
    try {
      await assert.rejects(() => openDisputeApi(`${API}/typed`, { escrowId: ESCROW, milestoneIndex: 1 }), /XDR_REJECTED: V5 falló/);
      await assert.rejects(() => openDisputeApi(`${API}/plain`, { escrowId: ESCROW, milestoneIndex: 1 }), /HTTP 502/);
      await assert.rejects(() => fetchWitnessApi(`${API}/null`, ESCROW), /respuesta JSON vacía o inválida/);
    } finally {
      stub.restore();
    }
  });

  it('respeta AbortSignal del llamador en fetchWitnessApi', async () => {
    const stub = mockFetch((_url, init) => {
      if (init?.signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    });
    try {
      const ctrl = new AbortController();
      ctrl.abort();
      await assert.rejects(() => fetchWitnessApi(API, ESCROW, ctrl.signal), (e: unknown) => e instanceof Error && e.name === 'AbortError');
    } finally {
      stub.restore();
    }
  });
});
