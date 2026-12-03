import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseSkillPolicy } from '@code-witness/core';
import { ApiError } from '../src/errors.ts';
import { createPolicyStore, type NewPolicy, type SqlClient } from '../src/witness/policy-store.ts';
import { ESCROW_ID, NOW, SKILL, control, treasury } from './helpers.ts';

const POLICY: NewPolicy = {
  escrowId: ESCROW_ID, skillMarkdown: SKILL, policy: parseSkillPolicy(SKILL), skillPolicyHash: new Uint8Array(32),
  signedPayload: new TextEncoder().encode('{}'), treasuryAccount: treasury.publicKey(), controlPubkey: control.publicKey(),
  signature: new Uint8Array(64), issuedAt: NOW,
};

interface FakeClient extends SqlClient { log: string[]; released: boolean; }

function fakeClient(active: Date | null, insertError?: unknown): FakeClient {
  const client: FakeClient = {
    log: [], released: false,
    async query(sql) {
      client.log.push(sql.split(/\s+/).slice(0, 2).join(' '));
      if (sql.startsWith('SELECT')) return { rows: active ? [{ issued_at: active }] : [] };
      if (sql.startsWith('INSERT') && insertError) throw insertError;
      return { rows: sql.startsWith('INSERT') ? [{ id: 7 }] : [] };
    },
    release() { client.released = true; },
  };
  return client;
}

async function replace(client: FakeClient): Promise<unknown> {
  return createPolicyStore({ connect: async () => client }).replaceActive(POLICY).catch((error: unknown) => error);
}

describe('createPolicyStore.replaceActive', () => {
  it('desactiva la vigente e inserta la nueva en una transacción', async () => {
    const client = fakeClient(new Date(NOW.getTime() - 1000));
    assert.deepEqual(await replace(client), { policyId: 7 }, 'devuelve el id insertado');
    assert.deepEqual(client.log, ['BEGIN', 'SELECT issued_at', 'UPDATE skill_policies', 'INSERT INTO', 'COMMIT'], 'orden de la transacción');
  });

  it('bloquea la fila activa con FOR UPDATE antes de comparar', async () => {
    const sqls: string[] = [];
    const client = fakeClient(null);
    const query = client.query.bind(client);
    client.query = async (sql, params) => { sqls.push(sql); return query(sql, params); };
    await replace(client);
    assert.ok(sqls.some((sql) => sql.includes('AND active FOR UPDATE')), 'SELECT … FOR UPDATE de la activa');
  });

  it('rechaza un issuedAt igual al de la activa con STALE_POLICY y ROLLBACK', async () => {
    const client = fakeClient(NOW);
    const error = await replace(client);
    assert.ok(error instanceof ApiError && error.code === 'STALE_POLICY', 'misma fecha no reemplaza');
    assert.equal(client.log.at(-1), 'ROLLBACK', 'deshace la transacción');
  });

  it('traduce la violación de idx_skill_active a POLICY_CONFLICT', async () => {
    const error = await replace(fakeClient(null, { code: '23505' }));
    assert.ok(error instanceof ApiError && error.code === 'POLICY_CONFLICT', 'registro concurrente');
  });

  it('propaga otros errores de la BD tras ROLLBACK', async () => {
    const client = fakeClient(null, new Error('conexión perdida'));
    const error = await replace(client);
    assert.ok(error instanceof Error && error.message === 'conexión perdida', 'no lo disfraza');
    assert.equal(client.log.at(-1), 'ROLLBACK', 'deshace la transacción');
  });

  it('libera la conexión aunque falle', async () => {
    const client = fakeClient(NOW);
    await replace(client);
    assert.equal(client.released, true, 'release() siempre');
  });

  it('guarda el YAML como JSON y los binarios como Buffer', async () => {
    let params: unknown[] = [];
    const client = fakeClient(null);
    const query = client.query.bind(client);
    client.query = async (sql, values = []) => { if (sql.startsWith('INSERT')) params = values; return query(sql, values); };
    await replace(client);
    assert.equal(params[3], JSON.stringify(POLICY.policy), 'policy_yaml JSONB serializado');
    assert.ok(Buffer.isBuffer(params[8]) && params[8].length === 64, 'signature BYTEA de 64 bytes');
  });
});
