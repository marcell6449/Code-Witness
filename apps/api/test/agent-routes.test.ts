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

  it('POST /api/escrows/dispute ancla, valida XDR, firma con AGENT_KEY y envía', async () => {
    const app = Fastify();
    const rawXdr = readFileSync(new URL('dispute.xdr', FIXTURES_DIR), 'utf8').trim();
    const parsed = TransactionBuilder.fromXDR(rawXdr, Networks.TESTNET) as Transaction;
    const signerKey = Keypair.random();
    const env = parsed.toEnvelope();
    env.v1().tx().sourceAccount(xdr.MuxedAccount.keyTypeEd25519(signerKey.rawPublicKey()));
    const unsignedXdr = env.toXDR('base64');
    const data = JSON.parse(readFileSync(new URL('expected.json', FIXTURES_DIR), 'utf8')) as { contractId: string };
    const escrow: EscrowView = { ...mockEscrow, contractId: data.contractId };
    const reasons: string[] = [];
    const tw: Tw = {
      ...mockTw(escrow, unsignedXdr),
      buildDispute: async (_id, _i, _s, reason) => { reasons.push(reason); return { unsignedXdr }; },
      submit: async () => ({ hash: 'ef'.repeat(32), status: 'SUCCESS' }),
    };
    await app.register(disputeRoutes({
      tw, signerKey,
      anchorForDispute: async () => ({ alertId: 'alert-42', merkleRoot: 'bb'.repeat(32) }),
    }));
    const res = await app.inject({ method: 'POST', url: '/api/escrows/dispute', payload: { escrowId: data.contractId, milestoneIndex: 1 } });
    assert.equal(res.statusCode, 200, 'disputa enviada');
    assert.deepEqual(reasons, [`alert-42|${'bb'.repeat(32)}`], 'reason = <alertId>|<merkleRoot>');
    assert.equal(res.json().hash, 'ef'.repeat(32), 'devuelve hash');
  });
});
