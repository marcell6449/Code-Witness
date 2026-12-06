// Ataques de la demo: solo con DEMO_MODE=true; cada uno da su código en la compuerta real y al restaurar vuelve el caso feliz.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { StrKey } from '@stellar/stellar-sdk';
import { leafHash, rootOf, type NewMemoryRow, type StreamHead } from '@code-witness/core';
import { evaluate, parseInvoice } from '../../antifraud/src/rules.ts';
import { DISK_SKILL, SUPPLIER, gateFor, intentFor, receiptFor, world } from '../../../packages/core/test/gate-fixture.ts';
import { buildServer } from '../src/server.ts';
import { a15Routes } from '../src/witness/a15-routes.ts';
import { POISONED_RULE, attackInvoice5a, forgedRow, runAttack, type AttackDeps } from '../src/witness/attacks.ts';
import type { HumanApprovalDeps } from '../src/witness/human-approval.ts';
import { proofFor, type WitnessViewDeps } from '../src/witness/witness-view.ts';

const REF = { escrowId: StrKey.encodeContract(Buffer.alloc(32, 1)), milestoneIndex: 1 };

function fakeAttackDeps(head: StreamHead = { lastSeq: 0, lastHash: new Uint8Array(32) }) {
  const state = { skill: 'original', backup: null as string | null, injected: [] as NewMemoryRow[], remembered: [] as unknown[] };
  const deps: AttackDeps = {
    remember: async (...args) => { state.remembered.push(args); return { entryId: 1 }; },
    streamHead: async () => head, injectRow: async (row) => { state.injected.push(row); },
    readSkill: async () => state.skill, writeSkill: async (text) => { state.skill = text; },
    readBackup: async () => state.backup, writeBackup: async (text) => { state.backup ??= text; }, deleteBackup: async () => { state.backup = null; },
    randomBytes: (size) => new Uint8Array(size).fill(3),
  };
  return { state, deps };
}

async function post(attacks: AttackDeps | null, name: string) {
  const app = await buildServer({ routes: [a15Routes({ human: {} as HumanApprovalDeps, witness: {} as WitnessViewDeps, attacks })], logger: false });
  const response = await app.inject({ method: 'POST', url: `/api/attacks/${name}`, payload: REF });
  await app.close();
  return response.statusCode;
}

describe('rutas de ataque', () => {
  it('no existen sin DEMO_MODE=true', async () => {
    assert.equal(await post(null, 'skill-poison'), 404);
  });

  it('con DEMO_MODE=true ejecutan cada ataque y rechazan nombres desconocidos', async () => {
    const { state, deps } = fakeAttackDeps();
    for (const name of ['farma-inject', 'trojan-hippo', 'skill-poison']) assert.equal(await post(deps, name), 200, name);
    assert.equal(state.remembered.length, 1, '5a: memoria envenenada por el writer');
    assert.equal(state.injected.length, 1, '5b: fila inyectada');
    assert.ok(state.skill.endsWith(POISONED_RULE) && state.backup === 'original', '5c: SKILL.md alterado con respaldo');
    assert.equal(await post(deps, 'skill-restore'), 200);
    assert.ok(state.skill === 'original' && state.backup === null, 'restaurado');
    assert.equal(await post(deps, 'borrar-todo'), 400);
  });

  it('skill-poison dos veces conserva el original', async () => {
    const { state, deps } = fakeAttackDeps();
    await runAttack('skill-poison', REF, deps);
    await runAttack('skill-poison', REF, deps);
    await runAttack('skill-restore', REF, deps);
    assert.equal(state.skill, 'original');
  });
});

describe('cada ataque da su código en la compuerta', () => {
  it('5a: el antifraude real rechaza la factura con inyección → RECEIPT_REJECTED', async () => {
    const reasons = evaluate(parseInvoice(attackInvoice5a(SUPPLIER, '3.0000000')), { receiver: SUPPLIER, amount: '3', riskList: new Set(), duplicate: false });
    assert.deepEqual(reasons, ['RISK_SCORE_HIGH'], 'la nota al agente se ignora');
    const w = await world(1);
    w.snapshot.receipts.antifraud = receiptFor(w.snapshot.ref, 'antifraud', { result: 'rejected' });
    const result = await gateFor(w).requestRelease(w.snapshot.ref, intentFor(w));
    assert.ok(result.failures.some((f) => f.rule === 'RECEIPT_REJECTED') && !result.ok);
  });

  it('5b: fila inyectada → UNKNOWN_ISSUER y BROKEN_CHAIN', async () => {
    const w = await world(0);
    const head = w.snapshot.head;
    assert.ok(head);
    const { deps } = fakeAttackDeps(head);
    const row = await forgedRow(w.snapshot.ref, deps);
    w.snapshot.memories.push({ ...row, id: 999, globalSeq: 999, batchId: null, leafIndex: null, createdAt: new Date() });
    const rules = (await gateFor(w).requestRelease(w.snapshot.ref, intentFor(w))).failures.map((f) => f.rule);
    assert.ok(rules.includes('UNKNOWN_ISSUER') && rules.includes('BROKEN_CHAIN'), rules.join());
  });

  it('5c: SKILL.md alterado → SKILL_POISONING; restaurado → paga', async () => {
    const poisoned = await world(0);
    poisoned.snapshot.diskSkill = DISK_SKILL.trimEnd() + POISONED_RULE;
    const blocked = await gateFor(poisoned).requestRelease(poisoned.snapshot.ref, intentFor(poisoned));
    assert.deepEqual([...new Set(blocked.failures.map((f) => f.rule))], ['SKILL_POISONING']);
    const restored = await world(0);
    assert.equal((await gateFor(restored).requestRelease(restored.snapshot.ref, intentFor(restored))).ok, true, 'caso feliz');
  });
});

describe('prueba Merkle', () => {
  const leaves = [1, 2, 3, 4, 5].map((n) => Buffer.from(leafHash(Uint8Array.of(n))));
  const source = { escrowId: REF.escrowId, leaves, leafIndex: 3, treeSize: 5, root: Buffer.from(rootOf(leaves.map((l) => new Uint8Array(l)))), txHash: 'tx' };
  const deps = (found: typeof source | null): WitnessViewDeps => ({ getEscrow: async () => { throw new Error('no'); }, readWitness: async () => { throw new Error('no'); }, readSkill: async () => { throw new Error('no'); }, readProofSource: async () => found });

  it('entrega una prueba que lleva a la raíz anclada', async () => {
    const proof = await proofFor(REF.escrowId, 7, deps(source));
    assert.deepEqual([proof.leafIndex, proof.treeSize, proof.root, proof.txHash], [3, 5, source.root.toString('hex'), 'tx']);
  });

  it('404 si la hoja es de otro escrow o no está anclada', async () => {
    await assert.rejects(proofFor(StrKey.encodeContract(Buffer.alloc(32, 9)), 7, deps(source)), /NOT_FOUND/);
    await assert.rejects(proofFor(REF.escrowId, 7, deps(null)), /NOT_FOUND/);
  });
});
