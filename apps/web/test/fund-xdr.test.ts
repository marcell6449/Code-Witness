import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import type { EscrowTerms, FundExpected } from '@code-witness/core';
import { Keypair, Networks, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import {
  buildApproveExpectedFromConfig, buildFundExpectedFromConfig, decodeFundSummary, FundXdrError,
  validateBeforeSign, validateFundBeforeSign, verifySignedPreservesBody,
} from '../src/lib/fund-xdr.ts';
import type { FundWebConfig, WebConfig } from '../src/lib/config.ts';

const FIXTURES_DIR = new URL('../../../packages/core/test/fixtures/', import.meta.url);
const FUND_XDR = readFileSync(new URL('fund.xdr', FIXTURES_DIR), 'utf8').trim();
const APPROVE_XDR = readFileSync(new URL('approve.xdr', FIXTURES_DIR), 'utf8').trim();
const EXPECTED = JSON.parse(readFileSync(new URL('expected.json', FIXTURES_DIR), 'utf8')) as {
  contractId: string; treasury: string; usdcSac: string; amount: string; escrow: EscrowTerms;
};

describe('decodeFundSummary', () => {
  it('decodifica contrato, función, firmante y monto legible del XDR real', () => {
    const summary = decodeFundSummary(FUND_XDR);
    assert.equal(summary.contractId, EXPECTED.contractId, 'contrato del escrow');
    assert.equal(summary.functionName, 'fund_escrow', 'función invocada');
    assert.equal(summary.source, EXPECTED.treasury, 'tesorería origen');
    assert.equal(summary.amountUsdc, '1.0000000', 'monto en USDC');
    assert.equal(summary.authCount, 1, 'una autorización');
    assert.equal(summary.milestones.length, 3, 'decodifica los 3 hitos del escrow desde el XDR');
    assert.equal(summary.milestones[2]?.approvalsTarget, 2, 'hito 3 exige 2 aprobaciones');
    assert.equal(summary.milestones[0]?.receiver, EXPECTED.escrow.milestones[0]?.receiver, 'decodifica receptor');
  });

  it('rechaza XDR mal formado', () => {
    assert.throws(() => decodeFundSummary('no-es-xdr'), FundXdrError, 'XDR inválido');
  });
});

describe('validateFundBeforeSign', () => {
  it('devuelve SIN VALIDAR si todavía falta configuración esperada', async () => {
    const res = await validateFundBeforeSign(FUND_XDR, null, { horizonUrl: 'https://horizon-testnet.stellar.org' });
    assert.equal(res.status, 'unvalidated', 'estado sin validar');
    assert.equal(res.label, 'SIN VALIDAR', 'etiqueta pedida por B06');
  });

  it('valida V1-V6 con xdr-guard: acepta válido y rechaza monto alterado en V5', async () => {
    const tx = TransactionBuilder.fromXDR(FUND_XDR, Networks.TESTNET) as Transaction;
    const seq = (BigInt(tx.sequence) - 1n).toString();
    const expected: FundExpected = {
      action: 'fund', amount: EXPECTED.amount, contractId: EXPECTED.contractId, treasury: EXPECTED.treasury,
      controlPubkey: EXPECTED.treasury, usdcSac: EXPECTED.usdcSac, escrow: EXPECTED.escrow,
      rpcUrl: 'https://soroban-testnet.stellar.org', horizonUrl: 'https://horizon-testnet.stellar.org', maxAuthExpirationLedger: 1000,
    };
    const fakeFetch: typeof fetch = async () => new Response(JSON.stringify({ sequence: seq }), { status: 200 });
    const nowSeconds = () => 1_796_243_600;
    const good = await validateFundBeforeSign(FUND_XDR, expected, { horizonUrl: expected.horizonUrl, fetch: fakeFetch, nowSeconds });
    assert.equal(good.status, 'validated', 'XDR real válido pasa V1-V6');
    const bad = await validateFundBeforeSign(FUND_XDR, { ...expected, amount: '2.0000000' }, { horizonUrl: expected.horizonUrl, fetch: fakeFetch, nowSeconds });
    assert.equal(bad.status, 'rejected', 'monto alterado rechazado');
    assert.equal(bad.label, 'V5', 'rechazo exacto en capa V5, no V2 por reloj');
  });

  it('construye FundExpected y ApproveExpected desde configuración del navegador y valida XDR reales V1-V6', async () => {
    const webCfg: WebConfig = { cavosAppId: 'app-id', cavosEnvironment: 'development', horizonUrl: 'https://horizon-testnet.stellar.org', usdc: { code: 'USDC', issuer: EXPECTED.escrow.roles.platform } };
    const fundCfg: FundWebConfig = {
      apiUrl: 'http://localhost:4001', rpcUrl: 'https://soroban-testnet.stellar.org', usdcSacId: EXPECTED.usdcSac,
      escrowContractId: EXPECTED.contractId, scale: 'rehearsal', defaultAmount: '1.0000000',
      roles: {
        supplier: EXPECTED.escrow.roles.serviceProviders[0] ?? '', agent: EXPECTED.escrow.roles.releaseSigners[0] ?? '',
        admin: EXPECTED.escrow.roles.admin, platform: EXPECTED.escrow.roles.platform, auditor: EXPECTED.escrow.roles.disputeResolvers[0] ?? '',
      },
    };
    const control = Keypair.random().publicKey();
    const nowSeconds = () => 1_796_243_600;
    const fundTx = TransactionBuilder.fromXDR(FUND_XDR, Networks.TESTNET) as Transaction;
    const fundExp = buildFundExpectedFromConfig(FUND_XDR, webCfg, fundCfg, EXPECTED.contractId, EXPECTED.treasury, control);
    const fundOk = await validateBeforeSign(FUND_XDR, fundExp, { horizonUrl: webCfg.horizonUrl, fetch: async () => new Response(JSON.stringify({ sequence: (BigInt(fundTx.sequence) - 1n).toString() })), nowSeconds });
    assert.equal(fundOk.status, 'validated', 'fund.xdr real pasa V1-V6 desde config navegador');

    const appTx = TransactionBuilder.fromXDR(APPROVE_XDR, Networks.TESTNET) as Transaction;
    const appExp = buildApproveExpectedFromConfig(webCfg, fundCfg, EXPECTED.contractId, 2, EXPECTED.treasury, control);
    const appOk = await validateBeforeSign(APPROVE_XDR, appExp, { horizonUrl: webCfg.horizonUrl, fetch: async () => new Response(JSON.stringify({ sequence: (BigInt(appTx.sequence) - 1n).toString() })), nowSeconds });
    assert.equal(appOk.status, 'validated', 'approve.xdr real pasa V1-V6 desde config navegador');
  });
});

describe('verifySignedPreservesBody', () => {
  it('acepta si solo se agregó la firma válida de la clave de control', () => {
    const control = Keypair.random();
    const tx = TransactionBuilder.fromXDR(FUND_XDR, Networks.TESTNET) as Transaction;
    tx.sign(control);
    const verified = verifySignedPreservesBody(FUND_XDR, tx.toXDR(), control.publicKey());
    assert.equal(verified.innerHash, tx.hash().toString('hex'), 'devuelve innerHash');
  });

  it('rechaza si falta controlPubkey, viene sin firma o se alteró la comisión', () => {
    const control = Keypair.random();
    assert.throws(() => verifySignedPreservesBody(FUND_XDR, FUND_XDR, ''), FundXdrError, 'controlPubkey obligatorio');
    assert.throws(() => verifySignedPreservesBody(FUND_XDR, FUND_XDR, control.publicKey()), FundXdrError, 'sin firma');

    const tx = TransactionBuilder.fromXDR(FUND_XDR, Networks.TESTNET) as Transaction;
    const env = tx.toEnvelope();
    env.v1().tx().fee(999_999);
    const tampered = TransactionBuilder.fromXDR(env.toXDR('base64'), Networks.TESTNET) as Transaction;
    tampered.sign(control);
    assert.throws(() => verifySignedPreservesBody(FUND_XDR, tampered.toXDR(), control.publicKey()), FundXdrError, 'comisión alterada');
  });
});
