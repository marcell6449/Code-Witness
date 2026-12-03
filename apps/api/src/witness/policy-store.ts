// Tabla skill_policies (001_init.sql). Una sola política activa por escrow (idx_skill_active); G0 usa la de
// `issuedAt` más reciente, así que una firma más vieja nunca reemplaza a la vigente.
import type { SkillPolicyConfig } from '@code-witness/core';
import { ApiError } from '../errors.ts';

const UNIQUE_VIOLATION = '23505';

export interface NewPolicy {
  escrowId: string; skillMarkdown: string; policy: SkillPolicyConfig; skillPolicyHash: Uint8Array; signedPayload: Uint8Array;
  treasuryAccount: string; controlPubkey: string; signature: Uint8Array; issuedAt: Date;
}
export interface PolicyStore { replaceActive(policy: NewPolicy): Promise<{ policyId: number }>; }

export interface SqlClient { query(sql: string, params?: unknown[]): Promise<{ rows: unknown[] }>; release(): void; }
export interface SqlPool { connect(): Promise<SqlClient>; }

const SELECT_ACTIVE = 'SELECT issued_at FROM skill_policies WHERE escrow_id = $1 AND active FOR UPDATE';
const DEACTIVATE = 'UPDATE skill_policies SET active = false WHERE escrow_id = $1 AND active';
const INSERT = `INSERT INTO skill_policies (escrow_id, skill_id, skill_markdown, policy_yaml, skill_policy_hash, signed_payload,
  treasury_account, control_pubkey, signature, issued_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`;

function insertParams(p: NewPolicy): unknown[] {
  return [p.escrowId, p.policy.skill_id, p.skillMarkdown, JSON.stringify(p.policy), Buffer.from(p.skillPolicyHash),
    Buffer.from(p.signedPayload), p.treasuryAccount, p.controlPubkey, Buffer.from(p.signature), p.issuedAt];
}

function column(row: unknown, name: string): unknown {
  return typeof row === 'object' && row !== null ? Reflect.get(row, name) : undefined;
}

function readIssuedAt(row: unknown): Date {
  const value = column(row, 'issued_at');
  if (!(value instanceof Date)) throw new ApiError('INTERNAL', 'skill_policies.issued_at no es una fecha');
  return value;
}

function readId(row: unknown): number {
  const value = column(row, 'id');
  if (typeof value !== 'number') throw new ApiError('INTERNAL', 'INSERT en skill_policies no devolvió id');
  return value;
}

async function assertNewer(client: SqlClient, policy: NewPolicy): Promise<void> {
  const { rows } = await client.query(SELECT_ACTIVE, [policy.escrowId]);
  const active = rows[0];
  if (active !== undefined && readIssuedAt(active).getTime() >= policy.issuedAt.getTime()) {
    throw new ApiError('STALE_POLICY', 'issuedAt no es posterior al de la política activa');
  }
}

async function replaceIn(client: SqlClient, policy: NewPolicy): Promise<number> {
  await assertNewer(client, policy);
  await client.query(DEACTIVATE, [policy.escrowId]);
  const { rows } = await client.query(INSERT, insertParams(policy));
  return readId(rows[0]);
}

const isUniqueViolation = (error: unknown): boolean => column(error, 'code') === UNIQUE_VIOLATION;

async function inTransaction(client: SqlClient, policy: NewPolicy): Promise<number> {
  await client.query('BEGIN');
  try {
    const policyId = await replaceIn(client, policy);
    await client.query('COMMIT');
    return policyId;
  } catch (error) {
    await client.query('ROLLBACK');
    if (isUniqueViolation(error)) throw new ApiError('POLICY_CONFLICT', 'otra política se registró a la vez; reintentar');
    throw error;
  }
}

export function createPolicyStore(pool: SqlPool): PolicyStore {
  return {
    async replaceActive(policy) {
      const client = await pool.connect();
      try {
        return { policyId: await inTransaction(client, policy) };
      } finally {
        client.release();
      }
    },
  };
}
