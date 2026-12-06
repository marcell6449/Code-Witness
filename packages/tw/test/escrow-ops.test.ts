// Cuerpos enviados a Trustless Work y lectura de la respuesta del deploy, con la red inyectada.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { Keypair, Networks, TransactionBuilder } from '@stellar/stellar-sdk';
import { createTwOps, type DeployRequest } from '../src/index.ts';

const G = Keypair.random().publicKey();
const C = `C${'A'.repeat(55)}`;
const SIGNED = signedFixture();
const HASH = Buffer.from(TransactionBuilder.fromXDR(SIGNED, Networks.TESTNET).hash()).toString('hex');

function signedFixture(): string {
  const raw = readFileSync(new URL('../../core/test/fixtures/fund.xdr', import.meta.url), 'utf8').trim();
  const tx = TransactionBuilder.fromXDR(raw, Networks.TESTNET);
  tx.sign(Keypair.random());
  return tx.toXDR();
}

function ops(respond: (url: string) => { status?: number; body: unknown }) {
  const sent: { url: string; body: unknown }[] = [];
  const fake: typeof fetch = async (input, init) => {
    sent.push({ url: String(input), body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const { status = 200, body } = respond(String(input));
    return new Response(JSON.stringify(body), { status });
  };
  return { ops: createTwOps({ baseUrl: 'https://tw.test', apiKey: 'k', fetch: fake }), sent };
}

const request: DeployRequest = {
  signer: G, engagementId: 'e', title: 't', description: 'd', platformFee: 0, trustline: { symbol: 'USDC', address: G },
  roles: { approvers: [G], serviceProviders: [G], releaseSigners: [G], disputeResolvers: [G], platform: G, admin: G, observers: [] },
  milestones: [{ description: 'h1', amount: '0.3000000', receiver: G, approvalsTarget: 1 }],
};

describe('createTwOps', () => {
  it('envía los montos del deploy como número', async () => {
    const { ops: tw, sent } = ops(() => ({ body: { unsignedXdr: 'x', contractId: C } }));
    await tw.buildDeploy(request);
    assert.deepEqual((sent[0]?.body as DeployRequest & { milestones: { amount: unknown }[] }).milestones[0]?.amount, 0.3, 'la API v2 espera number');
  });

  it('devuelve el contractId previsto por el build del deploy', async () => {
    const { ops: tw } = ops(() => ({ body: { unsignedXdr: 'x', contractId: C } }));
    assert.equal((await tw.buildDeploy(request)).contractId, C, 'se guarda antes de enviar');
  });

  it('usa la ruta y el cuerpo de approve-milestones', async () => {
    const { ops: tw, sent } = ops(() => ({ body: { unsignedXdr: 'x' } }));
    await tw.buildApprove(C, G, [2]);
    assert.deepEqual(sent[0], { url: 'https://tw.test/escrow/multi-release/v2/approve-milestones', body: { contractId: C, approver: G, milestoneIndexes: [2] } }, 'ruta y cuerpo de la doc');
  });

  it('confirma un deploy que devuelve contractId sin code', async () => {
    const { ops: tw } = ops(() => ({ body: { txHash: HASH, ledger: 1, contractId: C, escrow: {} } }));
    assert.deepEqual(await tw.submitDeploy(SIGNED), { hash: HASH, status: 'SUCCESS', contractId: C }, 'variante de deploy exitoso');
  });

  it('confirma un deploy con el indexador atrasado, sin contractId', async () => {
    const { ops: tw } = ops(() => ({ body: { txHash: HASH, ledger: 1, code: 'STELLAR_TX_SUBMITTED_INDEXER_LAGGING' } }));
    assert.deepEqual(await tw.submitDeploy(SIGNED), { hash: HASH, status: 'SUCCESS', contractId: null }, 'se usa el contractId del build');
  });

  it('marca UNKNOWN si el hash no coincide', async () => {
    const { ops: tw } = ops(() => ({ body: { txHash: 'otro', ledger: 1, contractId: C } }));
    assert.equal((await tw.submitDeploy(SIGNED)).status, 'UNKNOWN', 'no se da por confirmado');
  });

  it('marca UNKNOWN ante un error HTTP que no garantiza el rechazo', async () => {
    const { ops: tw } = ops(() => ({ status: 500, body: { code: 'INTERNAL' } }));
    assert.equal((await tw.submitDeploy(SIGNED)).status, 'UNKNOWN', 'resultado incierto');
  });
});
