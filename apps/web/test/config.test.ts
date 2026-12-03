import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { WebConfigError, readFundConfig, readWebConfig } from '../src/lib/config.ts';

const ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
const VALID = {
  NEXT_PUBLIC_CAVOS_APP_ID: 'app-publico', NEXT_PUBLIC_CAVOS_ENV: 'development',
  NEXT_PUBLIC_STELLAR_HORIZON_URL: 'https://horizon-testnet.stellar.org', NEXT_PUBLIC_USDC_ISSUER: ISSUER,
};

function expectMissing(env: Record<string, string | undefined>, name: string): void {
  assert.throws(() => readWebConfig(env), (e: unknown) => e instanceof WebConfigError && e.variable === name, `${name} es obligatoria`);
}

describe('readWebConfig', () => {
  it('lee la configuración completa', () => {
    assert.deepEqual(readWebConfig(VALID), {
      cavosAppId: 'app-publico', cavosEnvironment: 'development',
      horizonUrl: 'https://horizon-testnet.stellar.org', usdc: { code: 'USDC', issuer: ISSUER },
    }, 'valores del .env.local');
  });

  it('quita la barra final de Horizon', () => {
    const config = readWebConfig({ ...VALID, NEXT_PUBLIC_STELLAR_HORIZON_URL: 'https://horizon-testnet.stellar.org/' });
    assert.equal(config.horizonUrl, 'https://horizon-testnet.stellar.org', 'sin barra final');
  });

  for (const name of Object.keys(VALID)) {
    it(`rechaza ${name} vacía`, () => {
      expectMissing({ ...VALID, [name]: '   ' }, name);
    });
  }

  it('rechaza un entorno de Cavos desconocido', () => {
    expectMissing({ ...VALID, NEXT_PUBLIC_CAVOS_ENV: 'staging' }, 'NEXT_PUBLIC_CAVOS_ENV');
  });

  it('rechaza un emisor USDC que no es una cuenta G', () => {
    expectMissing({ ...VALID, NEXT_PUBLIC_USDC_ISSUER: 'G...ISSUER' }, 'NEXT_PUBLIC_USDC_ISSUER');
  });

  it('rechaza Horizon sin https', () => {
    expectMissing({ ...VALID, NEXT_PUBLIC_STELLAR_HORIZON_URL: 'http://horizon-testnet.stellar.org' }, 'NEXT_PUBLIC_STELLAR_HORIZON_URL');
  });

  it('rechaza una llave de servidor de Cavos como appId', () => {
    expectMissing({ ...VALID, NEXT_PUBLIC_CAVOS_APP_ID: 'cav_secreto' }, 'NEXT_PUBLIC_CAVOS_APP_ID');
  });
});

describe('readFundConfig', () => {
  it('lee las variables de escrow, escala y roles normalizando barras finales', () => {
    const cfg = readFundConfig({
      NEXT_PUBLIC_API_URL: 'http://localhost:4001/',
      NEXT_PUBLIC_STELLAR_RPC_URL: 'https://soroban-testnet.stellar.org/',
      NEXT_PUBLIC_USDC_SAC_ID: `C${'U'.repeat(55)}`,
      NEXT_PUBLIC_ESCROW_CONTRACT_ID: `C${'E'.repeat(55)}`,
      NEXT_PUBLIC_DEMO_SCALE: 'final',
      NEXT_PUBLIC_SUPPLIER_PUBKEY: `G${'S'.repeat(55)}`,
      NEXT_PUBLIC_AGENT_PUBKEY: `G${'A'.repeat(55)}`,
      NEXT_PUBLIC_ADMIN_PUBKEY: `G${'D'.repeat(55)}`,
      NEXT_PUBLIC_PLATFORM_PUBKEY: `G${'P'.repeat(55)}`,
      NEXT_PUBLIC_AUDITOR_PUBKEY: `G${'R'.repeat(55)}`,
    });
    assert.equal(cfg.apiUrl, 'http://localhost:4001');
    assert.equal(cfg.rpcUrl, 'https://soroban-testnet.stellar.org');
    assert.equal(cfg.scale, 'final');
    assert.equal(cfg.defaultAmount, '10.0000000');
    assert.equal(cfg.roles.supplier, `G${'S'.repeat(55)}`);
    assert.equal(cfg.roles.auditor, `G${'R'.repeat(55)}`);
  });

  it('usa rehearsal (1.0000000 USDC) por defecto', () => {
    const cfg = readFundConfig({});
    assert.equal(cfg.scale, 'rehearsal');
    assert.equal(cfg.defaultAmount, '1.0000000');
  });
});
