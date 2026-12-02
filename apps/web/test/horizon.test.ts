import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { HorizonError, fetchAccountSummary, stellarExpertUrl } from '../src/lib/horizon.ts';

const HORIZON = 'https://horizon-testnet.stellar.org';
const ACCOUNT = `G${'A'.repeat(55)}`;
const USDC = { code: 'USDC', issuer: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5' };

const ACCOUNT_JSON = {
  account_id: ACCOUNT,
  balances: [
    { asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: USDC.issuer, balance: '20.0000000' },
    { asset_type: 'native', balance: '0.0000000' },
  ],
  signers: [{ key: ACCOUNT, weight: 1, type: 'ed25519_public_key' }],
  thresholds: { low_threshold: 0, med_threshold: 0, high_threshold: 0 },
  num_sponsored: 2,
};

function fakeFetch(status: number, body: unknown, seen: string[] = []): typeof fetch {
  return async (input) => {
    seen.push(String(input));
    return new Response(JSON.stringify(body), { status });
  };
}

describe('fetchAccountSummary', () => {
  it('resume saldo, trustline, signers y thresholds', async () => {
    const seen: string[] = [];
    const summary = await fetchAccountSummary({ fetch: fakeFetch(200, ACCOUNT_JSON, seen), horizonUrl: HORIZON }, ACCOUNT, USDC);
    assert.deepEqual(summary, {
      exists: true, xlm: '0.0000000', usdc: '20.0000000', numSponsored: 2,
      signers: [{ key: ACCOUNT, weight: 1 }], thresholds: { low: 0, med: 0, high: 0 },
    }, 'resumen de la cuenta');
    assert.deepEqual(seen, [`${HORIZON}/accounts/${ACCOUNT}`], 'consulta la cuenta pedida');
  });

  it('marca usdc null cuando no hay trustline', async () => {
    const body = { ...ACCOUNT_JSON, balances: [{ asset_type: 'native', balance: '0.0000000' }] };
    const summary = await fetchAccountSummary({ fetch: fakeFetch(200, body), horizonUrl: HORIZON }, ACCOUNT, USDC);
    assert.equal(summary.exists && summary.usdc, null, 'sin trustline');
  });

  it('no confunde un USDC de otro emisor', async () => {
    const fake = { asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: ACCOUNT, balance: '99.0000000' };
    const body = { ...ACCOUNT_JSON, balances: [fake, { asset_type: 'native', balance: '0.0000000' }] };
    const summary = await fetchAccountSummary({ fetch: fakeFetch(200, body), horizonUrl: HORIZON }, ACCOUNT, USDC);
    assert.equal(summary.exists && summary.usdc, null, 'solo cuenta el emisor fijado');
  });

  it('devuelve exists false cuando la cuenta aún no está en la red', async () => {
    const summary = await fetchAccountSummary({ fetch: fakeFetch(404, { status: 404 }), horizonUrl: HORIZON }, ACCOUNT, USDC);
    assert.deepEqual(summary, { exists: false }, 'cuenta sin crear');
  });

  it('falla ante un error de Horizon', async () => {
    await assert.rejects(fetchAccountSummary({ fetch: fakeFetch(500, {}), horizonUrl: HORIZON }, ACCOUNT, USDC), HorizonError, 'estado 500');
  });

  it('falla ante una respuesta mal formada', async () => {
    const body = { ...ACCOUNT_JSON, signers: [{ key: ACCOUNT, weight: '1' }] };
    await assert.rejects(fetchAccountSummary({ fetch: fakeFetch(200, body), horizonUrl: HORIZON }, ACCOUNT, USDC), HorizonError, 'peso como texto');
  });

  it('falla si Horizon responde otra cuenta', async () => {
    const body = { ...ACCOUNT_JSON, account_id: USDC.issuer };
    await assert.rejects(fetchAccountSummary({ fetch: fakeFetch(200, body), horizonUrl: HORIZON }, ACCOUNT, USDC), HorizonError, 'cuenta distinta');
  });

  it('rechaza una dirección que no es cuenta G', async () => {
    await assert.rejects(fetchAccountSummary({ fetch: fakeFetch(200, ACCOUNT_JSON), horizonUrl: HORIZON }, '../x', USDC), HorizonError, 'sin inyección en la URL');
  });
});

describe('stellarExpertUrl', () => {
  it('arma el enlace de cuenta y de transacción en testnet', () => {
    assert.equal(stellarExpertUrl('account', ACCOUNT), `https://stellar.expert/explorer/testnet/account/${ACCOUNT}`, 'cuenta');
    assert.equal(stellarExpertUrl('tx', 'ab'.repeat(32)), `https://stellar.expert/explorer/testnet/tx/${'ab'.repeat(32)}`, 'transacción');
  });

  it('rechaza un hash de transacción inválido', () => {
    assert.throws(() => stellarExpertUrl('tx', 'zz'), HorizonError, 'hash de 64 hex');
  });
});
