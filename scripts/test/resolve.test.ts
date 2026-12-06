// La lógica del auditor con el cliente real de Trustless Work sobre respuestas y XDR grabados.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import type { Tw } from '@code-witness/contracts';
import { createTw, TW_PROTOCOL_FEE_ACCOUNT } from '@code-witness/tw';
import { readFixture, recorded, resolveExpected, WITHIN_LIFETIME_SECONDS } from '../../packages/core/test/fixtures.ts';
import { resolveDispute, type ResolveRequest, type Signer } from '../lib/resolve.ts';
import { netTransfers } from '../lib/transfers.ts';

const json = (name: string): unknown => JSON.parse(readFileSync(new URL(`../../packages/tw/test/fixtures/${name}`, import.meta.url), 'utf8'));

function recordedTw(overrides: Partial<Tw> = {}): Tw {
  const fake: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith('resolve-dispute')) return Response.json({ unsignedXdr: readFixture('resolve-dispute.xdr') });
    return Response.json(json(url.includes('escrow-balances') ? 'escrow-balances.json' : 'get-escrow.json'));
  };
  const real = createTw({ baseUrl: 'https://tw.test', apiKey: 'k', fetch: fake });
  return { ...real, submit: async () => ({ hash: 'aa', status: 'SUCCESS' }), ...overrides };
}

function setup(overrides: Partial<Tw> = {}, publicKey = recorded().auditor) {
  const signed: string[] = [];
  const signer: Signer = { publicKey, sign: (xdr) => { signed.push(xdr); return xdr; } };
  const deps = { tw: recordedTw(overrides), signer, feeAccount: TW_PROTOCOL_FEE_ACCOUNT, nowSeconds: () => WITHIN_LIFETIME_SECONDS };
  const { contractId, distributions, milestoneIndex } = resolveExpected();
  const request: ResolveRequest = { escrowId: contractId, milestoneIndex, distributions };
  return { deps, request, signed };
}

describe('auditor: resolve-dispute', () => {
  it('valida, firma y envía la resolución', async () => {
    const { deps, request, signed } = setup();
    assert.deepEqual(await resolveDispute(request, deps), { hash: 'aa', status: 'SUCCESS' }, 'resultado del envío');
    assert.equal(signed.length, 1, 'una sola firma');
  });

  it('no firma si la llave no es resolutora', async () => {
    const { deps, request, signed } = setup({}, recorded().agent);
    await assert.rejects(resolveDispute(request, deps), /NOT_RESOLVER/, 'rol');
    assert.equal(signed.length, 0, 'sin firma');
  });

  it('no firma un hito sin disputa', async () => {
    const { deps, request, signed } = setup();
    await assert.rejects(resolveDispute({ ...request, milestoneIndex: 0 }, deps), /NOT_DISPUTED/, 'estado');
    assert.equal(signed.length, 0, 'sin firma');
  });

  it('exige que la suma sea el monto del hito', async () => {
    const { deps, request } = setup();
    const distributions = [{ address: recorded().treasury, amount: '0.1000000' }];
    await assert.rejects(resolveDispute({ ...request, distributions }, deps), /BAD_DISTRIBUTION/, 'suma');
  });

  it('no firma un XDR que reparte distinto de lo pedido', async () => {
    const { deps, request, signed } = setup();
    const swapped = [{ address: recorded().treasury, amount: '0.2000000' }, { address: recorded().supplier, amount: '0.1000000' }];
    await assert.rejects(resolveDispute({ ...request, distributions: swapped }, deps), /UNSAFE_XDR/, 'XDR del servidor');
    assert.equal(signed.length, 0, 'sin firma');
  });

  it('devuelve UNKNOWN sin reintentar', async () => {
    let sends = 0;
    const { deps, request } = setup({ submit: async () => { sends += 1; return { hash: 'bb', status: 'UNKNOWN' }; } });
    assert.equal((await resolveDispute(request, deps)).status, 'UNKNOWN', 'resultado incierto');
    assert.equal(sends, 1, 'un solo envío');
  });
});

describe('montos recibidos', () => {
  it('lista los movimientos que informa Horizon', async () => {
    const fake: typeof fetch = async () => Response.json({ _embedded: { records: [{ asset_balance_changes: [{ from: 'C', to: 'G', amount: '0.0997000', asset_code: 'USDC' }] }] } });
    assert.deepEqual(await netTransfers('https://h.test', 'aa', fake), ['0.0997000 USDC: C -> G'], 'neto recibido');
  });
});
