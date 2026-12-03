// POST /api/escrows/dispute (CLAUDE.md §7): ancla, lee el escrow on-chain, firma dispute-milestones como AGENT
// (approver) con reason = <alertId>|<merkleRoot> y registra cada resultado en audit_logs. Red y BD inyectadas.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { EscrowView, MilestoneView } from '@code-witness/contracts';
import type { AnchorResult } from '@code-witness/core';
import {
  Account, Address, Keypair, Networks, Operation, SorobanDataBuilder, StrKey, TransactionBuilder, nativeToScVal, xdr,
} from '@stellar/stellar-sdk';
import { disputeRoutes } from '../src/dispute/routes.ts';
import type { DisputeAudit, DisputeDeps } from '../src/dispute/open-dispute.ts';
import { buildServer } from '../src/server.ts';

const ESCROW = StrKey.encodeContract(Buffer.alloc(32, 9));
const NOW_SECONDS = 1_800_000_000;
const ROOT = 'ab'.repeat(32);
const ALERT_ID = 41;
const agent = Keypair.random();

/** XDR con la forma del real de TW (rehearsal/dispute-milestones.xdr): una llamada, auth del origen, sin memo. */
function disputeXdr(index: number, signer: string, reason: string, contract = ESCROW, fn = 'dispute_milestones'): string {
  const args = [new Address(signer).toScVal(), xdr.ScVal.scvVec([xdr.ScVal.scvU32(index)]), nativeToScVal(reason, { type: 'string' })];
  const invocation = new xdr.InvokeContractArgs({ contractAddress: new Address(contract).toScAddress(), functionName: fn, args });
  const auth = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(invocation), subInvocations: [] }),
  });
  const op = Operation.invokeContractFunction({ contract, function: fn, args, auth: [auth] });
  return new TransactionBuilder(new Account(signer, '100'), { fee: '100', networkPassphrase: Networks.TESTNET })
    .addOperation(op).setSorobanData(new SorobanDataBuilder().setResourceFee(17_000).build())
    .setTimebounds(0, NOW_SECONDS + 200).build().toXDR();
}

function milestone(overrides: Partial<MilestoneView> = {}): MilestoneView {
  return { index: 1, amount: '3.0000000', receiver: Keypair.random().publicKey(), status: 'completed', evidence: 'cd'.repeat(32),
    approvalsTarget: 1, approvedBy: [], disputed: false, resolved: false, released: false, ...overrides };
}

interface Harness { deps: DisputeDeps; audits: DisputeAudit[]; sent: string[]; actions: { status: string }[]; calls: string[] }

function harness(overrides: Partial<DisputeDeps> = {}, view: Partial<MilestoneView> = {}): Harness {
  const audits: DisputeAudit[] = [];
  const sent: string[] = [];
  const calls: string[] = [];
  const actions: { status: string }[] = [];
  const escrow: EscrowView = { contractId: ESCROW, roles: { approvers: [agent.publicKey(), Keypair.random().publicKey()] }, balance: '7.0000000', milestones: [milestone(view)] };
  const deps: DisputeDeps = {
    getEscrow: async () => { calls.push('get'); return escrow; },
    openDispute: async () => null,
    latestAlert: async () => ALERT_ID,
    anchorNow: async (): Promise<AnchorResult> => { calls.push('anchor'); return { status: 'confirmed', merkleRoot: ROOT, txHash: 'ee'.repeat(32) }; },
    anchoredRoot: async () => ROOT,
    buildDispute: async (_id, i, signer, reason) => { calls.push('build'); return { unsignedXdr: disputeXdr(i, signer, reason) }; },
    signer: agent,
    recordAction: async () => { actions.push({ status: 'submitting' }); return actions.length; },
    updateAction: async (id, status) => { const action = actions[id - 1]; if (action) action.status = status; },
    submit: async (signedXdr) => { sent.push(signedXdr); return { hash: TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET).hash().toString('hex'), status: 'SUCCESS' }; },
    audit: async (record) => { audits.push(record); return audits.length; },
    nowSeconds: () => NOW_SECONDS,
    ...overrides,
  };
  return { deps, audits, sent, actions, calls };
}

async function post(deps: DisputeDeps, body: unknown = { escrowId: ESCROW, milestoneIndex: 1 }) {
  const app = await buildServer({ routes: [disputeRoutes(deps)], logger: false });
  const response = await app.inject({ method: 'POST', url: '/api/escrows/dispute', payload: body as Record<string, unknown> });
  await app.close();
  return { status: response.statusCode, body: response.json() as { hash?: string; reason?: string; error?: { code: string } } };
}

describe('POST /api/escrows/dispute: caso feliz', () => {
  it('ancla, firma como AGENT y envía con reason = alertId|merkleRoot', async () => {
    const h = harness();
    const { status, body } = await post(h.deps);
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.reason, `${ALERT_ID}|${ROOT}`, 'motivo');
    const signed = TransactionBuilder.fromXDR(h.sent[0] ?? '', Networks.TESTNET);
    assert.equal(body.hash, signed.hash().toString('hex'), 'hash de la tx enviada');
    assert.equal(signed.signatures.length, 1, 'una firma');
    assert.ok(agent.verify(signed.hash(), signed.signatures[0]?.signature() ?? Buffer.alloc(0)), 'firmada por AGENT');
  });

  it('ancla antes de construir y registra la acción y la auditoría', async () => {
    const h = harness();
    await post(h.deps);
    assert.deepEqual(h.calls, ['get', 'anchor', 'build'], 'orden: GET on-chain, anclaje, build');
    assert.deepEqual(h.actions, [{ status: 'success' }], 'escrow_actions');
    assert.deepEqual(h.audits.map((a) => [a.ok, a.merkleRootHex]), [[true, ROOT]], 'audit_logs aprobado con la raíz');
  });
});

describe('POST /api/escrows/dispute: rechazos antes de firmar', () => {
  const cases: [string, Partial<DisputeDeps>, Partial<MilestoneView>, number, string][] = [
    ['hito ya disputado', {}, { disputed: true }, 409, 'ALREADY_DISPUTED'],
    ['hito liberado', {}, { released: true }, 409, 'MILESTONE_CLOSED'],
    ['hito resuelto', {}, { resolved: true }, 409, 'MILESTONE_CLOSED'],
    ['sin bloqueo previo de la compuerta', { latestAlert: async () => null }, {}, 409, 'NO_ALERT'],
    ['disputa anterior sin cerrar', { openDispute: async () => ({ txHash: 'ff'.repeat(32), status: 'uncertain' }) }, {}, 409, 'DISPUTE_PENDING'],
    ['anclaje fallido', { anchorNow: async () => ({ status: 'failed', code: 'ANCHOR_UNCONFIRMED', message: 'x' }) }, {}, 502, 'ANCHOR_FAILED'],
    ['hito sin lote confirmado', { anchoredRoot: async () => null }, {}, 409, 'NOT_ANCHORED'],
    ['AGENT no es approver', { signer: Keypair.random() }, {}, 409, 'SIGNER_NOT_APPROVER'],
    ['escrow ilegible', { getEscrow: async () => { throw new Error('TW caído'); } }, {}, 502, 'UPSTREAM_UNAVAILABLE'],
  ];
  for (const [name, overrides, view, status, code] of cases) {
    it(`${name} → ${code}, sin enviar y auditado`, async () => {
      const h = harness(overrides, view);
      const response = await post(h.deps);
      assert.deepEqual([response.status, response.body.error?.code], [status, code], 'respuesta');
      assert.equal(h.sent.length, 0, 'no se envía nada');
      assert.deepEqual(h.audits.map((a) => [a.ok, a.failures[0]?.rule]), [[false, code]], 'bloqueo en audit_logs');
    });
  }

  it('hito inexistente → 404', async () => {
    const response = await post(harness().deps, { escrowId: ESCROW, milestoneIndex: 3 });
    assert.equal(response.body.error?.code, 'NOT_FOUND', 'hito 3 no existe');
  });

  it('XDR de TW con otro motivo, otra función u otro contrato → UPSTREAM_INVALID sin firmar', async () => {
    const variants = [
      (i: number, s: string) => disputeXdr(i, s, 'otro motivo'),
      (i: number, s: string, r: string) => disputeXdr(i, s, r, ESCROW, 'release_funds'),
      (i: number, s: string, r: string) => disputeXdr(i, s, r, StrKey.encodeContract(Buffer.alloc(32, 1))),
    ];
    for (const variant of variants) {
      const h = harness({ buildDispute: async (_id, i, s, r) => ({ unsignedXdr: variant(i, s, r) }) });
      const response = await post(h.deps);
      assert.equal(response.body.error?.code, 'UPSTREAM_INVALID', 'XDR rechazado');
      assert.equal(h.sent.length, 0, 'no se envía');
    }
  });

  it('rechaza un cuerpo con campos extra o un escrow mal formado', async () => {
    assert.equal((await post(harness().deps, { escrowId: ESCROW, milestoneIndex: 1, reason: 'x' })).status, 400, 'campo extra');
    assert.equal((await post(harness().deps, { escrowId: 'C123', milestoneIndex: 1 })).status, 400, 'escrow inválido');
    assert.equal((await post(harness().deps, { escrowId: ESCROW, milestoneIndex: '1' })).status, 400, 'hito como texto');
  });
});

describe('POST /api/escrows/dispute: resultado del envío', () => {
  it('FAILED → DISPUTE_FAILED y la acción queda failed', async () => {
    const h = harness({ submit: async () => ({ hash: 'aa', status: 'FAILED' }) });
    const response = await post(h.deps);
    assert.equal(response.body.error?.code, 'DISPUTE_FAILED', 'código');
    assert.deepEqual(h.actions, [{ status: 'failed' }], 'acción fallida');
  });

  it('UNKNOWN → DISPUTE_UNCERTAIN, la acción queda uncertain y no se reintenta', async () => {
    const h = harness({ submit: async (x) => { h.sent.push(x); return { hash: 'aa', status: 'UNKNOWN' }; } });
    const response = await post(h.deps);
    assert.equal(response.body.error?.code, 'DISPUTE_UNCERTAIN', 'código');
    assert.equal(h.sent.length, 1, 'un solo envío');
    assert.deepEqual(h.actions, [{ status: 'uncertain' }], 'acción incierta');
  });

  it('un error al enviar cuenta como incierto (no se sabe si llegó a la red)', async () => {
    const h = harness({ submit: async () => { throw new Error('socket'); } });
    assert.equal((await post(h.deps)).body.error?.code, 'DISPUTE_UNCERTAIN', 'código');
    assert.deepEqual(h.actions, [{ status: 'uncertain' }], 'acción incierta');
  });
});
