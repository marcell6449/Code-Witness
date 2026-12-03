// Aprobación humana: challenge con datos on-chain y revisión campo por campo, firma Cavos y approve-milestones.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Account, Address, Keypair, Networks, Operation, StrKey, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { canonicalJson, prefixedMessageBytes, sha256, type MilestoneRef, type SignedReceipt } from '@code-witness/core';
import { buildServer } from '../src/server.ts';
import { a15Routes } from '../src/witness/a15-routes.ts';
import type { HumanApprovalDeps } from '../src/witness/human-approval.ts';
import type { WitnessViewDeps } from '../src/witness/witness-view.ts';

const NOW = new Date('2026-12-05T15:00:00.000Z');
const ESCROW = StrKey.encodeContract(Buffer.alloc(32, 2));
const control = Keypair.random();
const TREASURY = Keypair.random().publicKey();
const SUPPLIER = Keypair.random().publicKey();
const NONCE = { nonce: sha256(Uint8Array.of(1)), invoiceHash: sha256(Uint8Array.of(2)), reservedAt: null, consumedAt: null };

function approveXdr(milestoneIndex: number, signer = control): string {
  const args = [xdr.ScVal.scvVec([xdr.ScVal.scvU32(milestoneIndex)]), new Address(TREASURY).toScVal()];
  const call = new xdr.InvokeContractArgs({ contractAddress: new Address(ESCROW).toScAddress(), functionName: 'approve_milestones', args });
  const auth = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(call), subInvocations: [] }),
  });
  const tx = new TransactionBuilder(new Account(TREASURY, '10'), { fee: '100', networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.invokeHostFunction({ func: xdr.HostFunction.hostFunctionTypeInvokeContract(call), auth: [auth] }))
    .setTimeout(300).build();
  tx.sign(signer);
  return tx.toXDR();
}

function setup() {
  const stored: SignedReceipt[] = [];
  const sent: string[] = [];
  const refs: MilestoneRef[] = [];
  const human: HumanApprovalDeps = {
    activePolicy: async () => ({ escrowId: ESCROW, skillPolicyHash: sha256(Uint8Array.of(3)), signedPayload: new Uint8Array(), treasuryAccount: TREASURY, controlPubkey: control.publicKey(), signature: new Uint8Array(64), issuedAt: NOW }),
    milestone: async () => ({ amount: '4', receiver: SUPPLIER, status: 'completed', evidence: Buffer.from(NONCE.invoiceHash).toString('hex'), approvedBy: [], disputed: false, released: false }),
    findNonce: async () => NONCE,
    insertReceipt: async (receipt) => { stored.push(receipt); return { id: 77 }; },
    submitApproval: async (signedXdr, ref) => { sent.push(signedXdr); refs.push(ref); return { hash: 'h', status: 'SUCCESS' }; },
    now: () => NOW, randomBytes: (size) => new Uint8Array(size).fill(1),
  };
  const routes = [a15Routes({ human, witness: {} as WitnessViewDeps, attacks: null })];
  const request = async (method: 'GET' | 'POST', url: string, payload?: Record<string, unknown>) => {
    const app = await buildServer({ routes, logger: false });
    const response = await app.inject({ method, url, payload });
    await app.close();
    return { status: response.statusCode, body: response.json() as Record<string, unknown> };
  };
  return { stored, sent, refs, request };
}

const sign = (canonical: string, key = control) => Buffer.from(key.sign(Buffer.from(prefixedMessageBytes(new TextEncoder().encode(canonical))))).toString('base64');

async function challenge(s: ReturnType<typeof setup>): Promise<{ payload: Record<string, unknown>; canonical: string }> {
  const { body } = await s.request('GET', `/api/escrows/human-approval/challenge?escrowId=${ESCROW}&milestoneIndex=2`);
  return body as { payload: Record<string, unknown>; canonical: string };
}

describe('aprobación humana', () => {
  it('el challenge sale de on-chain, nonce y política', async () => {
    const { payload, canonical } = await challenge(setup());
    assert.deepEqual(payload, {
      domain: 'codewitness:v1:receipt', type: 'human_approval', escrowId: ESCROW, milestoneIndex: 2, receiver: SUPPLIER, amount: '4.0000000',
      invoiceHash: Buffer.from(NONCE.invoiceHash).toString('hex'), milestoneNonce: Buffer.from(NONCE.nonce).toString('hex'),
      skillPolicyHash: Buffer.from(sha256(Uint8Array.of(3))).toString('hex'), result: 'approved', issuedAt: NOW.toISOString(), expiresAt: '2026-12-05T15:30:00.000Z',
    });
    assert.equal(canonical, canonicalJson(payload), 'canónico RFC 8785');
  });

  it('acepta la firma Cavos y approve-milestones de la tesorería: guarda recibo y envía', async () => {
    const s = setup();
    const { canonical } = await challenge(s);
    const { status, body } = await s.request('POST', '/api/escrows/human-approval', { canonical, signature: sign(canonical), controlPubkey: control.publicKey(), signedXdr: approveXdr(2) });
    assert.equal(status, 200, JSON.stringify(body));
    assert.deepEqual(body, { hash: 'h', status: 'SUCCESS', receiptId: 77 });
    assert.equal(s.stored[0]?.issuerPubkey, control.publicKey(), 'emisor: clave de control');
    assert.equal(s.sent.length, 1, 'aprobación enviada');
    assert.deepEqual(s.refs, [{ escrowId: ESCROW, milestoneIndex: 2 }], 'el patrocinio recibe el hito revisado');
  });

  it('rechaza cada campo alterado del payload', async () => {
    const s = setup();
    const { payload } = await challenge(s);
    const changes: Record<string, unknown> = { receiver: Keypair.random().publicKey(), amount: '40.0000000', invoiceHash: 'ff'.repeat(32), milestoneNonce: 'ee'.repeat(32),
      skillPolicyHash: 'dd'.repeat(32), result: 'rejected', type: 'antifraud', domain: 'otro', milestoneIndex: 1, expiresAt: '2026-12-05T18:00:00.000Z' };
    for (const [key, value] of Object.entries(changes)) {
      const canonical = canonicalJson({ ...payload, [key]: value });
      const { status } = await s.request('POST', '/api/escrows/human-approval', { canonical, signature: sign(canonical), controlPubkey: control.publicKey(), signedXdr: approveXdr(2) });
      assert.ok(status >= 400, `${key} alterado → ${status}`);
    }
    assert.equal(s.stored.length + s.sent.length, 0, 'nada guardado ni enviado');
  });

  it('rechaza otra clave, firma inválida, XDR de otro hito o firmado por otro y texto no canónico', async () => {
    const s = setup();
    const { canonical, payload } = await challenge(s);
    const other = Keypair.random();
    const cases: [Record<string, unknown>, string][] = [
      [{ canonical, signature: sign(canonical, other), controlPubkey: other.publicKey(), signedXdr: approveXdr(2) }, 'UNKNOWN_ISSUER'],
      [{ canonical, signature: sign(canonical + ' '), controlPubkey: control.publicKey(), signedXdr: approveXdr(2) }, 'INVALID_SIG'],
      [{ canonical, signature: sign(canonical), controlPubkey: control.publicKey(), signedXdr: approveXdr(1) }, 'INVALID_SIG'],
      [{ canonical, signature: sign(canonical), controlPubkey: control.publicKey(), signedXdr: approveXdr(2, other) }, 'INVALID_SIG'],
      [{ canonical: JSON.stringify(payload, null, 1), signature: sign(canonical), controlPubkey: control.publicKey(), signedXdr: approveXdr(2) }, 'INVALID_MESSAGE'],
    ];
    for (const [body, code] of cases) {
      const response = await s.request('POST', '/api/escrows/human-approval', body);
      assert.equal((response.body.error as { code: string } | undefined)?.code, code, JSON.stringify(response.body));
    }
    assert.equal(s.sent.length, 0, 'nada enviado');
  });
});
