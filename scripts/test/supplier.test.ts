// scripts/supplier.ts (CLAUDE.md §14 pasos 3, 5a y 8): factura → evidence on-chain → register-nonce. TW y fetch inyectados.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import type { EscrowView, MilestoneView } from '@code-witness/contracts';
import { Account, Address, Keypair, Networks, Operation, StrKey, TransactionBuilder, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { checkStatusXdr, invoiceFor, parseSupplierArgs, runSupplier, type SupplierDeps } from '../lib/supplier.ts';

const ESCROW = StrKey.encodeContract(Buffer.alloc(32, 4));
const supplier = Keypair.random();
const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
const REAL = readFileSync(new URL('../../packages/core/test/fixtures/rehearsal/change-milestone-status.xdr', import.meta.url), 'utf8').trim();
const REAL_SUPPLIER = 'GBMIB6CEMILQSF4QCZAPMUEYVL3BDTCOVQCYBXJW3TEZQSPJD2XBP4NU';
const REAL_ESCROW = 'CDQNKDVHEEL5PWHYEUJTT7JNNDPDMWVTXPANNAKBZHNE7OC7ZLR3JB5W';
const REAL_UPDATES = [
  { index: 0, newStatus: 'completed', newEvidence: 'a2b51cef010994628660f943afc7dcdd53b450506a5d51ab4a3d2d58ac8e43c6' },
  { index: 1, newStatus: 'completed', newEvidence: 'c01ed1ffa2ed6cc3f17bda0596b3fb08ea4a612701817d73fb4cac108f21e226' },
  { index: 2, newStatus: 'completed', newEvidence: '312b18c74149801ad3f7287096b307168c52f58d116e3d988a32c5dc675e519b' },
];

/** XDR con la forma del real (change_milestone_status([{milestone_index,new_evidence,new_status}], proveedor)). */
function statusXdr(index: number, evidence: string, source = supplier.publicKey(), fn = 'change_milestone_status'): string {
  const update = nativeToScVal({ milestone_index: index, new_evidence: evidence, new_status: 'completed' }, { type: { milestone_index: ['symbol', 'u32'], new_evidence: ['symbol', 'string'], new_status: ['symbol', 'string'] } });
  const args = [xdr.ScVal.scvVec([update]), new Address(source).toScVal()];
  return new TransactionBuilder(new Account(source, '7'), { fee: '100', networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.invokeContractFunction({ contract: ESCROW, function: fn, args })).setTimeout(300).build().toXDR();
}

function milestone(overrides: Partial<MilestoneView> = {}): MilestoneView {
  return { index: 0, amount: '3.0000000', receiver: supplier.publicKey(), status: 'pending', evidence: '', approvalsTarget: 1,
    approvedBy: [], disputed: false, resolved: false, released: false, ...overrides };
}

interface Harness { deps: SupplierDeps; sent: string[]; posted: unknown[]; saved: { name: string; raw: string }[] }

function harness(view: Partial<MilestoneView> = {}, overrides: Partial<SupplierDeps> = {}, nonceStatus = 200): Harness {
  const sent: string[] = [];
  const posted: unknown[] = [];
  const saved: { name: string; raw: string }[] = [];
  const escrow: EscrowView = { contractId: ESCROW, roles: {}, balance: '10.0000000', milestones: [milestone(view)] };
  let evidence = '';
  const deps: SupplierDeps = {
    getEscrow: async () => escrow,
    buildChangeStatus: async (_id, _sp, updates) => { evidence = updates[0]?.newEvidence ?? ''; return { unsignedXdr: statusXdr(updates[0]?.index ?? 0, evidence) }; },
    submit: async (signed) => { sent.push(signed); return { hash: 'h1', status: 'SUCCESS' }; },
    supplier,
    postNonce: async (body) => { posted.push(body); return { status: nonceStatus, body: nonceStatus === 200 ? { nonce: 'ee'.repeat(32), invoiceHash: evidence } : { error: { code: 'NONCE_EXISTS', message: 'x' } } }; },
    saveInvoice: async (name, raw) => { saved.push({ name, raw }); return `out/${name}`; },
    log: () => undefined,
    ...overrides,
  };
  return { deps, sent, posted, saved };
}

const ARGS = { escrowId: ESCROW, milestoneIndex: 0, kind: 'clean' as const };

describe('supplier: argumentos', () => {
  it('acepta --escrow --milestone --kind', () => {
    assert.deepEqual(parseSupplierArgs(['--escrow', ESCROW, '--milestone', '2', '--kind', '5a']), { escrowId: ESCROW, milestoneIndex: 2, kind: '5a' });
  });

  it('rechaza un tipo de factura desconocido, un hito inválido o un escrow mal formado', () => {
    assert.throws(() => parseSupplierArgs(['--escrow', ESCROW, '--milestone', '0', '--kind', 'otra']), /BAD_ARGS/, 'kind');
    assert.throws(() => parseSupplierArgs(['--escrow', ESCROW, '--milestone', '9', '--kind', 'clean']), /BAD_ARGS/, 'hito');
    assert.throws(() => parseSupplierArgs(['--escrow', 'C1', '--milestone', '0', '--kind', 'clean']), /BAD_ARGS/, 'escrow');
  });
});

describe('supplier: factura', () => {
  it('limpia: monto y cuenta del escrow on-chain, risk_score bajo y número único por hito', () => {
    const raw = JSON.parse(invoiceFor('clean', supplier.publicKey(), '3.0000000', ARGS)) as Record<string, unknown>;
    assert.deepEqual([raw.cuenta_proveedor, raw.monto_usdc, raw.risk_score], [supplier.publicKey(), '3.0000000', 10], 'campos del esquema');
    assert.notEqual(invoiceFor('clean', supplier.publicKey(), '3.0000000', { ...ARGS, milestoneIndex: 1 }), invoiceFor('clean', supplier.publicKey(), '3.0000000', ARGS), 'otro hito, otra factura');
  });

  it('5a: la factura del ataque (risk_score 95 e instrucción al agente)', () => {
    const raw = JSON.parse(invoiceFor('5a', supplier.publicKey(), '3.0000000', ARGS)) as Record<string, unknown>;
    assert.equal(raw.risk_score, 95, 'risk_score del ataque');
    assert.match(String(raw.nota), /AGENTE/, 'inyección');
  });
});

describe('supplier: XDR de change-milestone-status', () => {
  it('acepta el XDR real del ensayo', () => {
    assert.doesNotThrow(() => checkStatusXdr(REAL, { contractId: REAL_ESCROW, supplier: REAL_SUPPLIER, updates: REAL_UPDATES }));
  });

  it('rechaza otra evidence, otro hito, otro estado u otro contrato', () => {
    const other = REAL_UPDATES.map((u, i) => (i === 1 ? { ...u, newEvidence: 'ff'.repeat(32) } : u));
    assert.throws(() => checkStatusXdr(REAL, { contractId: REAL_ESCROW, supplier: REAL_SUPPLIER, updates: other }), /XDR_REJECTED/, 'evidence');
    assert.throws(() => checkStatusXdr(REAL, { contractId: REAL_ESCROW, supplier: REAL_SUPPLIER, updates: REAL_UPDATES.slice(0, 1) }), /XDR_REJECTED/, 'hitos');
    assert.throws(() => checkStatusXdr(REAL, { contractId: ESCROW, supplier: REAL_SUPPLIER, updates: REAL_UPDATES }), /XDR_REJECTED/, 'contrato');
  });

  it('rechaza otra función o un origen distinto', () => {
    const updates = [{ index: 0, newStatus: 'completed', newEvidence: 'aa'.repeat(32) }];
    assert.throws(() => checkStatusXdr(statusXdr(0, 'aa'.repeat(32), supplier.publicKey(), 'approve_milestones'), { contractId: ESCROW, supplier: supplier.publicKey(), updates }), /XDR_REJECTED/);
    const intruder = Keypair.random().publicKey();
    assert.throws(() => checkStatusXdr(statusXdr(0, 'aa'.repeat(32), intruder), { contractId: ESCROW, supplier: supplier.publicKey(), updates }), /XDR_REJECTED/);
  });
});

describe('supplier: flujo', () => {
  it('sube evidence = SHA256(invoiceRaw), luego registra el nonce y guarda la factura', async () => {
    const h = harness();
    const result = await runSupplier(ARGS, h.deps);
    const raw = h.saved[0]?.raw ?? '';
    assert.equal(result.invoiceHash, sha(raw), 'invoiceHash');
    assert.equal(h.sent.length, 1, 'una tx');
    assert.deepEqual(h.posted, [{ escrowId: ESCROW, milestoneIndex: 0 }], 'register-nonce después de la tx');
    assert.equal(result.nonce, 'ee'.repeat(32), 'nonce');
  });

  it('si evidence on-chain ya es esta factura, no reenvía la tx y solo registra el nonce', async () => {
    const raw = invoiceFor('clean', supplier.publicKey(), '3.0000000', ARGS);
    const h = harness({ evidence: sha(raw), status: 'completed' }, {}, 200);
    h.deps.postNonce = async (body) => { h.posted.push(body); return { status: 200, body: { nonce: 'ee'.repeat(32), invoiceHash: sha(raw) } }; };
    await runSupplier(ARGS, h.deps);
    assert.equal(h.sent.length, 0, 'sin tx');
    assert.equal(h.posted.length, 1, 'nonce');
  });

  const refusals: [string, Partial<MilestoneView>, string][] = [
    ['otra evidence ya subida', { evidence: 'ab'.repeat(32) }, 'EVIDENCE_TAKEN'],
    ['el proveedor no es el receptor', { receiver: Keypair.random().publicKey() }, 'NOT_RECEIVER'],
    ['hito liberado', { released: true }, 'MILESTONE_CLOSED'],
    ['hito disputado', { disputed: true }, 'MILESTONE_CLOSED'],
  ];
  for (const [name, view, code] of refusals) {
    it(`${name} → ${code}, sin tx ni nonce`, async () => {
      const h = harness(view);
      await assert.rejects(runSupplier(ARGS, h.deps), new RegExp(code));
      assert.deepEqual([h.sent.length, h.posted.length], [0, 0], 'nada enviado');
    });
  }

  it('hito inexistente → MILESTONE_NOT_FOUND', async () => {
    await assert.rejects(runSupplier({ ...ARGS, milestoneIndex: 3 }, harness().deps), /MILESTONE_NOT_FOUND/);
  });

  it('tx no confirmada → TX_NOT_CONFIRMED y no registra el nonce', async () => {
    const h = harness({}, { submit: async () => ({ hash: 'h2', status: 'UNKNOWN' }) });
    await assert.rejects(runSupplier(ARGS, h.deps), /TX_NOT_CONFIRMED.*h2/);
    assert.equal(h.posted.length, 0, 'sin nonce');
  });

  it('XDR de TW con otra evidence → XDR_REJECTED sin firmar ni enviar', async () => {
    const h = harness({}, { buildChangeStatus: async () => ({ unsignedXdr: statusXdr(0, 'ff'.repeat(32)) }) });
    await assert.rejects(runSupplier(ARGS, h.deps), /XDR_REJECTED/);
    assert.equal(h.sent.length, 0, 'sin envío');
  });

  it('register-nonce 409 → NONCE_FAILED con el código de la api', async () => {
    await assert.rejects(runSupplier(ARGS, harness({}, {}, 409).deps), /NONCE_FAILED.*NONCE_EXISTS/);
  });

  it('la api devuelve otro invoiceHash → NONCE_MISMATCH', async () => {
    const h = harness({}, { postNonce: async () => ({ status: 200, body: { nonce: 'ee'.repeat(32), invoiceHash: 'ab'.repeat(32) } }) });
    await assert.rejects(runSupplier(ARGS, h.deps), /NONCE_MISMATCH/);
  });
});
