import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ApiError } from '../src/errors.ts';
import { createApproversLoader } from '../src/witness/escrow-approvers.ts';
import { treasury } from './helpers.ts';

describe('createApproversLoader', () => {
  const escrow = (roles: Record<string, string | string[]>) => ({ contractId: 'C', roles, balance: '0', milestones: [] });

  it('devuelve roles.approvers del escrow on-chain', async () => {
    const load = createApproversLoader({ getEscrow: async () => escrow({ approvers: [treasury.publicKey()] }) });
    assert.deepEqual(await load('C'), [treasury.publicKey()], 'lista de approvers');
  });

  it('falla cerrado si approvers no es una lista', async () => {
    const load = createApproversLoader({ getEscrow: async () => escrow({ approvers: treasury.publicKey() }) });
    await assert.rejects(load('C'), (e: unknown) => e instanceof ApiError && e.code === 'UPSTREAM_INVALID', 'forma inesperada');
  });

  it('falla cerrado si Trustless Work falla', async () => {
    const load = createApproversLoader({ getEscrow: async () => { throw new Error('HTTP 503'); } });
    await assert.rejects(load('C'), (e: unknown) => e instanceof ApiError && e.code === 'UPSTREAM_UNAVAILABLE', 'TW caído');
  });
});
