import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import Fastify from 'fastify';
import type { EscrowView, RunAnchor, Tw } from '@code-witness/contracts';
import { mockAgentDeps, mockEscrow, mockTw } from '@code-witness/contracts/mocks';
import { Keypair, Networks, Transaction, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { fileURLToPath } from 'node:url';
import { agentRoutes } from '../src/agent/routes.ts';
import { disputeRoutes } from '../src/tw/dispute.ts';

const ESCROW = `C${'A'.repeat(55)}`;
const SKILL_PATH = fileURLToPath(new URL('../../../packages/agent/skills/codewitness-escrow-rehearsal/SKILL.md', import.meta.url));
const FIXTURES_DIR = new URL('../../../packages/core/test/fixtures/', import.meta.url);

describe('rutas agent/run y escrows/dispute (B13)', () => {
  it('POST /api/agent/run devuelve events, gate y anchor', async () => {
    const app = Fastify();
    await app.register(agentRoutes({
      skillFilePath: SKILL_PATH,
      createAgentDeps: (run) => mockAgentDeps(true, run),
      llm: {
        complete: async () => ({
          stopReason: 'end_turn', text: 'Listo', toolUses: [],
        }),
      },
      anchor: async (): Promise<RunAnchor> => ({ status: 'nothing_to_anchor' }),
    }));
    const res = await app.inject({ method: 'POST', url: '/api/agent/run', payload: { escrowId: ESCROW, milestoneIndex: 0, invoiceRaw: 'factura' } });
    assert.equal(res.statusCode, 200, 'HTTP 200');
    const body = res.json();
    assert.ok(Array.isArray(body.events), 'incluye events');
    assert.equal(body.anchor.status, 'nothing_to_anchor', 'incluye anchor');
  });

  it('POST /api/agent/run rechaza entrada inválida con 400', async () => {
    const app = Fastify();
    await app.register(agentRoutes({
      skillFilePath: SKILL_PATH,
      createAgentDeps: (run) => mockAgentDeps(true, run),
      llm: { complete: async () => ({ stopReason: 'end_turn', text: '', toolUses: [] }) },
    }));
    const res = await app.inject({ method: 'POST', url: '/api/agent/run', payload: { escrowId: 'bad', milestoneIndex: 0, invoiceRaw: '' } });
    assert.equal(res.statusCode, 400, 'rechaza entrada mal formada');
  });

  it('POST /api/escrows/dispute es idempotente si el hito ya está disputado', async () => {
    const app = Fastify();
    const disputed: EscrowView = {
      ...mockEscrow,
      milestones: mockEscrow.milestones.map((m, i) => (i === 1 ? { ...m, disputed: true } : m)),
    };
    const tw: Tw = mockTw(disputed);
    await app.register(disputeRoutes({
      tw, signerKey: Keypair.random(),
      anchorForDispute: async () => ({ alertId: 'alert-1', merkleRoot: 'aa'.repeat(32) }),
    }));
    const res = await app.inject({ method: 'POST', url: '/api/escrows/dispute', payload: { escrowId: mockEscrow.contractId, milestoneIndex: 1 } });
    assert.equal(res.statusCode, 409, 'no abre disputa duplicada');
    assert.equal(res.json().error.code, 'ALREADY_DISPUTED', 'código de idempotencia');
  });

  it('POST /api/escrows/dispute ancla, valida XDR completo, firma con AGENT_KEY y envía', async () => {
    const app = Fastify();
    const rawXdr = readFileSync(new URL('dispute.xdr', FIXTURES_DIR), 'utf8').trim();
    const parsed = TransactionBuilder.fromXDR(rawXdr, Networks.TESTNET) as Transaction;
    const signerKey = Keypair.random();
    const data = JSON.parse(readFileSync(new URL('expected.json', FIXTURES_DIR), 'utf8')) as { contractId: string };
    const reason = `alert-42|${'bb'.repeat(32)}`;
    const env = parsed.toEnvelope();
    env.v1().tx().sourceAccount(xdr.MuxedAccount.keyTypeEd25519(signerKey.rawPublicKey()));
    const op = env.v1().tx().operations()[0]?.body().invokeHostFunctionOp();
    const ic = op?.hostFunction().invokeContract();
    if (ic) ic.args([xdr.ScVal.scvAddress(xdr.ScAddress.scAddressTypeAccount(signerKey.xdrPublicKey())), xdr.ScVal.scvVec([xdr.ScVal.scvU32(1)]), xdr.ScVal.scvString(reason)]);
    const authRoot = op?.auth()[0]?.rootInvocation().function().contractFn();
    if (authRoot && ic) authRoot.args(ic.args());
    const unsignedXdr = env.toXDR('base64');
    const escrow: EscrowView = { ...mockEscrow, contractId: data.contractId };
    const tw: Tw = {
      ...mockTw(escrow, unsignedXdr),
      buildDispute: async () => ({ unsignedXdr }),
      submit: async () => ({ hash: 'ef'.repeat(32), status: 'SUCCESS' }),
    };
    await app.register(disputeRoutes({
      tw, signerKey,
      nowSeconds: () => 1_796_243_600,
      anchorForDispute: async () => ({ alertId: 'alert-42', merkleRoot: 'bb'.repeat(32) }),
    }));
    const res = await app.inject({ method: 'POST', url: '/api/escrows/dispute', payload: { escrowId: data.contractId, milestoneIndex: 1 } });
    assert.equal(res.statusCode, 200, 'disputa enviada');
    assert.equal(res.json().reason, reason, 'reason = <alertId>|<merkleRoot>');
    assert.equal(res.json().hash, 'ef'.repeat(32), 'devuelve hash');
  });

  it('POST /api/escrows/dispute rechaza XDR malicioso (p. ej. fund_escrow) sobre el mismo contrato', async () => {
    const app = Fastify();
    const fundXdr = readFileSync(new URL('fund.xdr', FIXTURES_DIR), 'utf8').trim();
    const parsed = TransactionBuilder.fromXDR(fundXdr, Networks.TESTNET) as Transaction;
    const signerKey = Keypair.random();
    const env = parsed.toEnvelope();
    env.v1().tx().sourceAccount(xdr.MuxedAccount.keyTypeEd25519(signerKey.rawPublicKey()));
    const data = JSON.parse(readFileSync(new URL('expected.json', FIXTURES_DIR), 'utf8')) as { contractId: string };
    const escrow: EscrowView = { ...mockEscrow, contractId: data.contractId };
    let submitted = false;
    const tw: Tw = {
      ...mockTw(escrow, env.toXDR('base64')),
      buildDispute: async () => ({ unsignedXdr: env.toXDR('base64') }),
      submit: async () => { submitted = true; return { hash: '0'.repeat(64), status: 'SUCCESS' }; },
    };
    await app.register(disputeRoutes({
      tw, signerKey,
      anchorForDispute: async () => ({ alertId: 'alert-1', merkleRoot: 'aa'.repeat(32) }),
    }));
    const res = await app.inject({ method: 'POST', url: '/api/escrows/dispute', payload: { escrowId: data.contractId, milestoneIndex: 1 } });
    assert.equal(res.statusCode, 502, 'rechaza función distinta a dispute_milestones');
    assert.equal(res.json().error.code, 'INVALID_DISPUTE_XDR', 'código de rechazo');
    assert.equal(submitted, false, 'jamás envía el XDR malicioso');
  });

  it('POST /api/agent/run rechaza invoiceRaw > 64 KiB con 400', async () => {
    const app = Fastify();
    await app.register(agentRoutes({
      skillFilePath: SKILL_PATH,
      createAgentDeps: (run) => mockAgentDeps(true, run),
      llm: { complete: async () => ({ stopReason: 'end_turn', text: '', toolUses: [] }) },
    }));
    const res = await app.inject({ method: 'POST', url: '/api/agent/run', payload: { escrowId: ESCROW, milestoneIndex: 0, invoiceRaw: 'x'.repeat(70_000) } });
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().error.code, 'INVALID_REQUEST');
  });

  it('POST /api/escrows/dispute rechaza hito cerrado, inexistente, merkleRoot inválido y concurrencia', async () => {
    const app = Fastify();
    const closed: EscrowView = {
      ...mockEscrow,
      milestones: mockEscrow.milestones.map((m, i) => (i === 0 ? { ...m, released: true } : m)),
    };
    let releaseAnchor: (() => void) | undefined;
    await app.register(disputeRoutes({
      tw: mockTw(closed), signerKey: Keypair.random(),
      anchorForDispute: async (ref) => {
        if (ref.milestoneIndex === 2) return { alertId: 'a', merkleRoot: 'corto' };
        await new Promise<void>((resolve) => { releaseAnchor = resolve; });
        return { alertId: 'a', merkleRoot: 'aa'.repeat(32) };
      },
    }));

    const closedRes = await app.inject({ method: 'POST', url: '/api/escrows/dispute', payload: { escrowId: mockEscrow.contractId, milestoneIndex: 0 } });
    assert.equal(closedRes.statusCode, 409);
    assert.equal(closedRes.json().error.code, 'MILESTONE_CLOSED');

    const missingRes = await app.inject({ method: 'POST', url: '/api/escrows/dispute', payload: { escrowId: mockEscrow.contractId, milestoneIndex: 99 } });
    assert.equal(missingRes.statusCode, 404);
    assert.equal(missingRes.json().error.code, 'MILESTONE_NOT_FOUND');

    const badRootRes = await app.inject({ method: 'POST', url: '/api/escrows/dispute', payload: { escrowId: mockEscrow.contractId, milestoneIndex: 2 } });
    assert.equal(badRootRes.statusCode, 502);
    assert.equal(badRootRes.json().error.code, 'INVALID_ANCHOR');

    const first = app.inject({ method: 'POST', url: '/api/escrows/dispute', payload: { escrowId: mockEscrow.contractId, milestoneIndex: 1 } });
    await new Promise((r) => setTimeout(r, 15));
    const concurrent = await app.inject({ method: 'POST', url: '/api/escrows/dispute', payload: { escrowId: mockEscrow.contractId, milestoneIndex: 1 } });
    assert.equal(concurrent.statusCode, 409);
    assert.equal(concurrent.json().error.code, 'DISPUTE_IN_PROGRESS');
    releaseAnchor?.();
    await first;
  });
});
