import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ApiError } from '../src/errors.ts';
import { createSignerLoader } from '../src/horizon.ts';
import { treasury } from './helpers.ts';

const HORIZON = 'https://horizon.test';

function loader(respond: (url: string) => Response | Promise<Response>) {
  const fetchFake: typeof fetch = async (input) => respond(String(input));
  return createSignerLoader({ horizonUrl: HORIZON, fetch: fetchFake });
}

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  const error = await promise.then(() => undefined, (e: unknown) => e);
  return error instanceof ApiError ? error.code : undefined;
}

describe('createSignerLoader', () => {
  it('lee signers y pesos de /accounts/{id}', async () => {
    let asked = '';
    const load = loader((url) => { asked = url; return Response.json({ signers: [{ key: treasury.publicKey(), weight: 1, type: 'ed25519_public_key' }] }); });
    assert.deepEqual(await load(treasury.publicKey()), [{ key: treasury.publicKey(), weight: 1 }], 'signer y peso');
    assert.equal(asked, `${HORIZON}/accounts/${treasury.publicKey()}`, 'endpoint de cuenta');
  });

  it('responde ACCOUNT_NOT_FOUND con HTTP 404', async () => {
    assert.equal(await codeOf(loader(() => new Response('', { status: 404 }))('G')), 'ACCOUNT_NOT_FOUND', 'cuenta inexistente');
  });

  it('falla cerrado con UPSTREAM_UNAVAILABLE ante HTTP 500', async () => {
    assert.equal(await codeOf(loader(() => new Response('', { status: 500 }))('G')), 'UPSTREAM_UNAVAILABLE', 'Horizon caído');
  });

  it('falla cerrado con UPSTREAM_UNAVAILABLE si la red falla', async () => {
    assert.equal(await codeOf(loader(() => { throw new TypeError('fetch failed'); })('G')), 'UPSTREAM_UNAVAILABLE', 'sin red');
  });

  it('rechaza un signer sin peso entero', async () => {
    const load = loader(() => Response.json({ signers: [{ key: treasury.publicKey(), weight: '1' }] }));
    assert.equal(await codeOf(load('G')), 'UPSTREAM_INVALID', 'peso mal formado');
  });

  it('rechaza una respuesta sin signers', async () => {
    assert.equal(await codeOf(loader(() => Response.json({ id: 'x' }))('G')), 'UPSTREAM_INVALID', 'falta signers');
  });
});
