import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import Fastify from 'fastify';
import type { EscrowTerms, FundExpected } from '@code-witness/core';
import { FeeBumpTransaction, Keypair, Networks, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import { computeFeeBumpBase, sponsorAndSubmit, SponsorError } from '../src/sponsor/sponsor.ts';
import { toEscrowTerms } from '../src/sponsor/escrow-terms.ts';
import { sponsorRoutes } from '../src/sponsor/routes.ts';

interface Recorded { contractId: string; treasury: string; usdcSac: string; amount: string; escrow: EscrowTerms }
const FIXTURES_DIR = new URL('../../../packages/core/test/fixtures/', import.meta.url);
const TW_FIXTURES_DIR = new URL('../../../packages/tw/test/fixtures/', import.meta.url);
const readFixture = (name: string): string => readFileSync(new URL(name, FIXTURES_DIR), 'utf8').trim();
const recorded = (): Recorded => JSON.parse(readFixture('expected.json')) as Recorded;

const CONTROL = Keypair.random();
const SPONSOR = Keypair.random();
const OTHER = Keypair.random();
const WITHIN_LIFETIME_SECONDS = 1_796_243_600;

function expectedFor(data: Recorded): FundExpected {
  return {
    action: 'fund', contractId: data.contractId, treasury: data.treasury, controlPubkey: CONTROL.publicKey(),
    usdcSac: data.usdcSac, escrow: data.escrow, amount: data.amount,
    rpcUrl: 'https://soroban-testnet.stellar.org', horizonUrl: 'https://horizon-testnet.stellar.org',
    maxAuthExpirationLedger: 1000,
  };
}

function signedFund(signers: Keypair[], feeOverride?: string): { signedXdr: string; expected: FundExpected; sequence: bigint } {
  const data = recorded();
  const tx = TransactionBuilder.fromXDR(readFixture('fund.xdr'), Networks.TESTNET);
  if (!(tx instanceof Transaction)) throw new Error('fixture inválido');
  let target = tx;
  if (feeOverride) {
    const env = tx.toEnvelope();
    env.v1().tx().fee(Number(feeOverride));
    const rebuilt = TransactionBuilder.fromXDR(env.toXDR('base64'), Networks.TESTNET);
    if (!(rebuilt instanceof Transaction)) throw new Error('rebuilt inválido');
    target = rebuilt;
  }
  if (signers.length > 0) target.sign(...signers);
  return { signedXdr: target.toXDR(), expected: expectedFor(data), sequence: BigInt(target.sequence) - 1n };
}

describe('sponsorAndSubmit (B12 / §8)', () => {
  it('envuelve en fee-bump firmado solo por SPONSOR_KEY, envía al RPC y confirma por innerHash', async () => {
    const { signedXdr, expected, sequence } = signedFund([CONTROL]);
    const sent: string[] = [];
    const polled: string[] = [];
    const tx = TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET) as Transaction;
    const expectedInnerHash = tx.hash().toString('hex');

    const result = await sponsorAndSubmit(
      { action: 'fund', escrowId: expected.contractId, signedXdr },
      {
        sponsorKey: SPONSOR,
        loadExpected: async () => expected,
        readChain: async () => ({ accountSequence: sequence, nowSeconds: WITHIN_LIFETIME_SECONDS }),
        sendToRpc: async (feeBumpXdr) => {
          sent.push(feeBumpXdr);
          const wrapped = TransactionBuilder.fromXDR(feeBumpXdr, Networks.TESTNET);
          assert.ok(wrapped instanceof FeeBumpTransaction, 'es FeeBumpTransaction');
          assert.equal(wrapped.feeSource, SPONSOR.publicKey(), 'feeSource es SPONSOR');
          assert.equal(wrapped.innerTransaction.hash().toString('hex'), expectedInnerHash, 'conserva innerHash');
          assert.equal(wrapped.signatures.length, 1, 'solo una firma en el sobre fee-bump');
          return { status: 'PENDING', hash: wrapped.hash().toString('hex') };
        },
        pollTransaction: async (hash) => { polled.push(hash); return 'SUCCESS'; },
      },
    );

    assert.equal(sent.length, 1, 'enviado al RPC');
    assert.deepEqual(polled, [expectedInnerHash], 'confirma por innerHash');
    assert.deepEqual(result, { hash: expectedInnerHash, status: 'SUCCESS' }, 'resultado confirmado');
  });

  it('rechaza XDR sin firmas o con más de una firma', async () => {
    const empty = signedFund([]);
    await assert.rejects(
      sponsorAndSubmit({ action: 'fund', escrowId: empty.expected.contractId, signedXdr: empty.signedXdr }, {
        sponsorKey: SPONSOR, loadExpected: async () => empty.expected,
        readChain: async () => ({ accountSequence: empty.sequence, nowSeconds: WITHIN_LIFETIME_SECONDS }),
        sendToRpc: async () => { throw new Error('no debe enviar'); }, pollTransaction: async () => 'FAILED',
      }),
      (e: unknown) => e instanceof SponsorError && e.code === 'INVALID_ENVELOPE_SIG',
      'sin firmas rechazado',
    );

    const two = signedFund([CONTROL, OTHER]);
    await assert.rejects(
      sponsorAndSubmit({ action: 'fund', escrowId: two.expected.contractId, signedXdr: two.signedXdr }, {
        sponsorKey: SPONSOR, loadExpected: async () => two.expected,
        readChain: async () => ({ accountSequence: two.sequence, nowSeconds: WITHIN_LIFETIME_SECONDS }),
        sendToRpc: async () => { throw new Error('no debe enviar'); }, pollTransaction: async () => 'FAILED',
      }),
      (e: unknown) => e instanceof SponsorError && e.code === 'INVALID_ENVELOPE_SIG',
      'firma de más rechazada',
    );
  });

  it('rechaza firma de otra llave distinta de controlPubkey', async () => {
    const wrong = signedFund([OTHER]);
    await assert.rejects(
      sponsorAndSubmit({ action: 'fund', escrowId: wrong.expected.contractId, signedXdr: wrong.signedXdr }, {
        sponsorKey: SPONSOR, loadExpected: async () => wrong.expected,
        readChain: async () => ({ accountSequence: wrong.sequence, nowSeconds: WITHIN_LIFETIME_SECONDS }),
        sendToRpc: async () => { throw new Error('no debe enviar'); }, pollTransaction: async () => 'FAILED',
      }),
      (e: unknown) => e instanceof SponsorError && e.code === 'INVALID_ENVELOPE_SIG',
      'llave ajena rechazada',
    );
  });

  it('rechaza XDR alterado en monto (delegado a xdr-guard V5)', async () => {
    const { signedXdr, expected, sequence } = signedFund([CONTROL]);
    const alteredExpected: FundExpected = { ...expected, amount: '2.0000000' };
    await assert.rejects(
      sponsorAndSubmit({ action: 'fund', escrowId: expected.contractId, signedXdr }, {
        sponsorKey: SPONSOR, loadExpected: async () => alteredExpected,
        readChain: async () => ({ accountSequence: sequence, nowSeconds: WITHIN_LIFETIME_SECONDS }),
        sendToRpc: async () => { throw new Error('no debe enviar'); }, pollTransaction: async () => 'FAILED',
      }),
      (e: unknown) => e instanceof SponsorError && e.code === 'XDR_REJECTED',
      'XDR alterado rechazado por xdr-guard',
    );
  });

  it('rechaza base sobre el límite de 100000 stroops', async () => {
    const { signedXdr, expected, sequence } = signedFund([CONTROL], '500000');
    await assert.rejects(
      sponsorAndSubmit({ action: 'fund', escrowId: expected.contractId, signedXdr }, {
        sponsorKey: SPONSOR, loadExpected: async () => expected,
        readChain: async () => ({ accountSequence: sequence, nowSeconds: WITHIN_LIFETIME_SECONDS }),
        sendToRpc: async () => { throw new Error('no debe enviar'); }, pollTransaction: async () => 'FAILED',
      }),
      (e: unknown) => e instanceof SponsorError && e.code === 'XDR_REJECTED',
      'comisión de inclusión sobre el tope rechazada',
    );
  });

  it('ruta Fastify /api/tx/sponsor-and-submit devuelve 400 ante SponsorError', async () => {
    const app = Fastify();
    const { signedXdr, expected, sequence } = signedFund([OTHER]);
    await app.register(sponsorRoutes({
      sponsorKey: SPONSOR, loadExpected: async () => expected,
      readChain: async () => ({ accountSequence: sequence, nowSeconds: WITHIN_LIFETIME_SECONDS }),
      sendToRpc: async () => ({ status: 'PENDING', hash: '' }), pollTransaction: async () => 'FAILED',
    }));
    const res = await app.inject({ method: 'POST', url: '/api/tx/sponsor-and-submit', payload: { action: 'fund', escrowId: expected.contractId, signedXdr } });
    assert.equal(res.statusCode, 400, 'devuelve 400');
    assert.equal(res.json().error.code, 'INVALID_ENVELOPE_SIG', 'código de error tipado');
  });

  it('computeFeeBumpBase rechaza base > 100000 stroops', () => {
    const { signedXdr } = signedFund([CONTROL], '500000');
    const tx = TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET) as Transaction;
    assert.throws(
      () => computeFeeBumpBase(tx),
      (e: unknown) => e instanceof SponsorError && e.code === 'FEE_BASE_TOO_HIGH',
      'base sobre 100000 rechazada',
    );
  });

  it('envuelve y confirma approve.xdr real en fee-bump', async () => {
    const data = recorded();
    const tx = TransactionBuilder.fromXDR(readFixture('approve.xdr'), Networks.TESTNET) as Transaction;
    tx.sign(CONTROL);
    const innerHash = tx.hash().toString('hex');
    const expected = {
      action: 'approve' as const, milestoneIndex: 2, contractId: data.contractId, treasury: data.treasury,
      controlPubkey: CONTROL.publicKey(), usdcSac: data.usdcSac, escrow: data.escrow,
      rpcUrl: 'https://soroban-testnet.stellar.org', horizonUrl: 'https://horizon-testnet.stellar.org', maxAuthExpirationLedger: 1000,
    };
    const res = await sponsorAndSubmit(
      { action: 'approve', escrowId: data.contractId, milestoneIndex: 2, signedXdr: tx.toXDR() },
      {
        sponsorKey: SPONSOR, loadExpected: async () => expected,
        readChain: async () => ({ accountSequence: BigInt(tx.sequence) - 1n, nowSeconds: WITHIN_LIFETIME_SECONDS }),
        sendToRpc: async () => ({ status: 'PENDING', hash: '0'.repeat(64) }),
        pollTransaction: async () => 'SUCCESS',
      },
    );
    assert.deepEqual(res, { hash: innerHash, status: 'SUCCESS' }, 'approve confirmado por innerHash');
  });

  it('toEscrowTerms convierte get-escrow.json real y rechaza respuestas mal formadas', () => {
    const raw = JSON.parse(readFileSync(new URL('get-escrow.json', TW_FIXTURES_DIR), 'utf8')) as Record<string, unknown>;
    const terms = toEscrowTerms(raw, String(raw.contractId));
    assert.equal(terms.engagementId, 'fixture-1', 'engagementId');
    assert.equal(terms.milestones.length, 3, 'tres hitos');
    assert.equal(terms.milestones[2]?.amount, '0.4000000', 'monto formateado');
    assert.throws(() => toEscrowTerms({}), SponsorError, 'objeto incompleto rechazado');
    assert.throws(() => toEscrowTerms(raw, `C${'Z'.repeat(55)}`), SponsorError, 'contractId distinto rechazado');
  });

  it('ruta Fastify /api/tx/sponsor-and-submit exige milestoneIndex entero para approve', async () => {
    const app = Fastify();
    const { signedXdr, expected, sequence } = signedFund([CONTROL]);
    await app.register(sponsorRoutes({
      sponsorKey: SPONSOR, loadExpected: async () => expected,
      readChain: async () => ({ accountSequence: sequence, nowSeconds: WITHIN_LIFETIME_SECONDS }),
      sendToRpc: async () => ({ status: 'PENDING', hash: '' }), pollTransaction: async () => 'FAILED',
    }));
    const res = await app.inject({ method: 'POST', url: '/api/tx/sponsor-and-submit', payload: { action: 'approve', escrowId: expected.contractId, signedXdr } });
    assert.equal(res.statusCode, 400, 'approve sin milestoneIndex devuelve 400');
    assert.equal(res.json().error.code, 'INVALID_REQUEST', 'código INVALID_REQUEST');
  });

  it('devuelve UNKNOWN ante error de red en RPC o TRY_AGAIN_LATER, y sondea ante DUPLICATE', async () => {
    const { signedXdr, expected, sequence } = signedFund([CONTROL]);
    const innerHash = (TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET) as Transaction).hash().toString('hex');
    const baseDeps = {
      sponsorKey: SPONSOR, loadExpected: async () => expected,
      readChain: async () => ({ accountSequence: sequence, nowSeconds: WITHIN_LIFETIME_SECONDS }),
    };

    const onThrow = await sponsorAndSubmit({ action: 'fund', escrowId: expected.contractId, signedXdr }, {
      ...baseDeps, sendToRpc: async () => { throw new Error('timeout'); }, pollTransaction: async () => 'SUCCESS',
    });
    assert.deepEqual(onThrow, { hash: innerHash, status: 'UNKNOWN' }, 'error de red tras envío es UNKNOWN con innerHash');

    const onTryLater = await sponsorAndSubmit({ action: 'fund', escrowId: expected.contractId, signedXdr }, {
      ...baseDeps, sendToRpc: async () => ({ status: 'TRY_AGAIN_LATER', hash: '' }), pollTransaction: async () => 'SUCCESS',
    });
    assert.deepEqual(onTryLater, { hash: innerHash, status: 'UNKNOWN' }, 'TRY_AGAIN_LATER es UNKNOWN');

    const onDuplicate = await sponsorAndSubmit({ action: 'fund', escrowId: expected.contractId, signedXdr }, {
      ...baseDeps, sendToRpc: async () => ({ status: 'DUPLICATE', hash: '' }), pollTransaction: async () => 'SUCCESS',
    });
    assert.deepEqual(onDuplicate, { hash: innerHash, status: 'SUCCESS' }, 'DUPLICATE consulta por innerHash');
  });
});
