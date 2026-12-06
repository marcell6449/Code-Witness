// Compuerta (§7, §14): casos felices, ataques 5a/5b/5c, recibos ajenos, vencidos o consumidos, pagos
// concurrentes, timeouts y errores de lectura (no paga), resultado incierto que bloquea el hito.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { signEntryHash, type GateRun } from '../src/index.ts';
import { at } from './fixtures.ts';
import { DISK_SKILL, ESCROW, gateFor, intentFor, receiptFor, world, type World } from './gate-fixture.ts';

const rulesOf = (result: GateRun): string[] => [...new Set(result.failures.map((failure) => failure.rule))].sort();

async function release(w: World, extra: Record<string, unknown> = {}, timeoutMs?: number): Promise<GateRun> {
  return gateFor(w, timeoutMs).requestRelease(w.snapshot.ref, intentFor(w, extra));
}

function blocked(result: GateRun, w: World, ...rules: string[]): void {
  assert.equal(result.ok, false, 'bloqueado');
  rules.forEach((rule) => assert.ok(rulesOf(result).includes(rule), `${rule} en ${rulesOf(result).join(',')}`));
  assert.equal(result.releaseTxHash, undefined, 'sin pago');
  assert.ok(!w.log.includes('submit'), 'no se envía nada');
  assert.equal(w.audits.at(-1)?.ok, false, 'bloqueo en audit_logs');
}

describe('compuerta: casos felices', () => {
  it('hito 1: antifraude, memorias íntegras y ancladas → paga y consume', async () => {
    const w = await world(0);
    const result = await release(w);
    assert.deepEqual(result.failures, [], 'sin fallos');
    assert.equal(result.releaseTxHash, 'releasetx');
    assert.deepEqual(result.checks.map((c) => `${c.id}:${c.status}`), ['G0:ok', 'G1:ok', 'G2:ok', 'G3:ok', 'G4:ok', 'G5:ok']);
    assert.deepEqual(w.log, ['reserve', 'record releasetx', 'submit', 'consume', 'action success'], 'tx_hash guardado antes de enviar');
    assert.deepEqual(w.audits, [{ ok: true, rules: [] }], 'aprobación en audit_logs');
  });

  it('hito 3 de alto valor: antifraude + Cavos + aprobación on-chain → paga', async () => {
    const result = await release(await world(2));
    assert.deepEqual(result.failures, []);
  });
});

describe('compuerta: códigos por regla para la interfaz', () => {
  it('cada comprobación fallida lleva los códigos que se levantaron en ella, y las demás ninguno', async () => {
    const w = await world(0);
    delete w.snapshot.receipts.antifraud;
    const { checks } = await release(w);
    assert.deepEqual(checks.find((check) => check.id === 'G1')?.codes, ['MISSING_RECEIPT'], 'G1 explica su rojo');
    assert.deepEqual(checks.filter((check) => check.id !== 'G1').map((check) => check.codes), [undefined, undefined, undefined, undefined, undefined], 'sin códigos');
  });
});

describe('compuerta: veto de quien llama (solo endurece)', () => {
  const veto = { rule: 'GATE_UNAVAILABLE' as const, detail: 'memoria no escrita' };

  it('un caso que pagaría queda bloqueado: G0-G4 se evalúan, G5 no corre y se audita', async () => {
    const w = await world(0);
    const result = await gateFor(w).requestRelease(w.snapshot.ref, intentFor(w), veto);
    blocked(result, w, 'GATE_UNAVAILABLE');
    assert.deepEqual(result.checks.map((c) => `${c.id}:${c.status}`), ['G0:ok', 'G1:ok', 'G2:ok', 'G3:ok', 'G4:ok', 'G5:skipped']);
    assert.deepEqual(w.log, [], 'ni reserva ni envío');
  });

  it('acumula el veto con los fallos propios de la compuerta', async () => {
    const w = await world(0);
    delete w.snapshot.receipts.antifraud;
    blocked(await gateFor(w).requestRelease(w.snapshot.ref, intentFor(w), veto), w, 'GATE_UNAVAILABLE', 'MISSING_RECEIPT');
  });

  it('un intent inválido con veto conserva ambos motivos', async () => {
    const w = await world(0);
    blocked(await gateFor(w).requestRelease(w.snapshot.ref, intentFor(w, { amount: '1' }), veto), w, 'GATE_UNAVAILABLE', 'INVALID_INTENT');
  });
});

describe('compuerta: ataques de la demo', () => {
  it('5a: la factura engañó al agente pero el antifraude rechazó → RECEIPT_REJECTED', async () => {
    const w = await world(1);
    w.snapshot.receipts.antifraud = receiptFor(w.snapshot.ref, 'antifraud', { result: 'rejected' });
    w.located = null;
    blocked(await release(w), w, 'RECEIPT_REJECTED');
  });

  it('5a: sin consulta al antifraude → MISSING_RECEIPT', async () => {
    const w = await world(1);
    w.snapshot.receipts = {};
    blocked(await release(w), w, 'MISSING_RECEIPT');
  });

  it('5b: fila inyectada en la BD firmada con otra llave → UNKNOWN_ISSUER', async () => {
    const w = await world(0);
    const intruder = Keypair.random();
    const row = at(w.snapshot.memories, 1);
    w.snapshot.memories[1] = { ...row, payload: { antifraud: 'approved', source: 'tool' }, signerPubkey: intruder.publicKey(), signature: signEntryHash(row.entryHash, intruder) };
    blocked(await release(w), w, 'UNKNOWN_ISSUER');
  });

  it('5b: fila con firma alterada → INVALID_SIG', async () => {
    const w = await world(0);
    w.snapshot.memories[1] = { ...at(w.snapshot.memories, 1), signature: new Uint8Array(64) };
    blocked(await release(w), w, 'INVALID_SIG');
  });

  it('5c: SKILL.md editado en disco → SKILL_POISONING; restaurado → paga', async () => {
    const w = await world(0);
    w.snapshot.diskSkill = DISK_SKILL.replace('high_value_threshold_usdc: "4.0000000"', 'high_value_threshold_usdc: "400.0000000"');
    blocked(await release(w), w, 'SKILL_POISONING');
    const restored = await world(0);
    assert.equal((await release(restored)).ok, true, 'restaurado');
  });
});

describe('compuerta: recibos', () => {
  it('rechaza el recibo de otro hito', async () => {
    const w = await world(0);
    w.snapshot.receipts.antifraud = receiptFor({ escrowId: ESCROW, milestoneIndex: 1 }, 'antifraud');
    blocked(await release(w), w, 'PARAMETER_MISMATCH', 'NONCE_MISMATCH');
  });

  it('rechaza un recibo de otro monto', async () => {
    const w = await world(0);
    w.snapshot.receipts.antifraud = receiptFor(w.snapshot.ref, 'antifraud', { amount: '2.0000000' });
    blocked(await release(w), w, 'PARAMETER_MISMATCH');
  });

  it('rechaza un recibo vencido', async () => {
    const w = await world(0);
    w.snapshot.receipts.antifraud = receiptFor(w.snapshot.ref, 'antifraud', { expiresAt: '2026-12-04T14:59:59.000Z' });
    blocked(await release(w), w, 'EXPIRED_RECEIPT');
  });

  it('rechaza un recibo consumido', async () => {
    const w = await world(0);
    const receipt = w.snapshot.receipts.antifraud;
    assert.ok(receipt);
    w.snapshot.receipts.antifraud = { ...receipt, consumedAt: new Date() };
    blocked(await release(w), w, 'REPLAYED_RECEIPT');
  });

  it('rechaza repetir un pago ya hecho', async () => {
    const w = await world(0);
    assert.equal((await release(w)).ok, true, 'primer pago');
    w.log.length = 0;
    blocked(await release(w), w, 'REPLAYED_RECEIPT');
  });

  it('rechaza un recibo firmado por otro emisor', async () => {
    const w = await world(0);
    const receipt = w.snapshot.receipts.antifraud;
    assert.ok(receipt);
    w.snapshot.receipts.antifraud = { ...receipt, issuerPubkey: Keypair.random().publicKey() };
    blocked(await release(w), w, 'UNKNOWN_ISSUER');
  });

  it('rechaza un payload que no coincide con su canónico', async () => {
    const w = await world(0);
    const receipt = w.snapshot.receipts.antifraud;
    assert.ok(receipt);
    w.snapshot.receipts.antifraud = { ...receipt, payload: { ...receipt.payload, result: 'approved', amount: '9.0000000' } };
    blocked(await release(w), w, 'PAYLOAD_MISMATCH');
  });

  it('alto valor sin recibo humano → MISSING_RECEIPT; sin aprobación on-chain → MISSING_ONCHAIN_APPROVAL', async () => {
    const w = await world(2);
    delete w.snapshot.receipts.human_approval;
    w.snapshot.milestone.approvedBy = [];
    blocked(await release(w), w, 'MISSING_RECEIPT', 'MISSING_ONCHAIN_APPROVAL');
  });
});

describe('compuerta: intent, escrow y fallos acumulados', () => {
  it('intent de otro hito → INTENT_MISMATCH sin leer nada', async () => {
    const w = await world(0);
    w.load = new Error('no debe leerse');
    blocked(await release(w, { milestoneIndex: 1 }), w, 'INTENT_MISMATCH');
  });

  it('intent con receiver o amount del modelo → INVALID_INTENT', async () => {
    const w = await world(0);
    blocked(await release(w, { amount: '999' }), w, 'INVALID_INTENT');
  });

  it('cita una memoria de otro stream → BROKEN_CHAIN', async () => {
    const w = await world(0);
    blocked(await release(w, { citedEntryIds: [9999] }), w, 'BROKEN_CHAIN');
  });

  it('acumula fallos de varias capas', async () => {
    const w = await world(0);
    w.snapshot.milestone = { ...w.snapshot.milestone, disputed: true, evidence: 'ff'.repeat(32) };
    w.snapshot.receipts.antifraud = receiptFor(w.snapshot.ref, 'antifraud', { result: 'rejected' });
    const result = await release(w);
    blocked(result, w, 'RECEIPT_REJECTED', 'EVIDENCE_MISMATCH', 'MILESTONE_DISPUTED');
    assert.equal(result.checks.find((check) => check.id === 'G5')?.status, 'skipped', 'G5 no corre');
  });

  it('hito no completado o ya liberado → MILESTONE_NOT_COMPLETED', async () => {
    const w = await world(0);
    w.snapshot.milestone.released = true;
    blocked(await release(w), w, 'MILESTONE_NOT_COMPLETED');
  });
});

describe('compuerta: anclaje (G4)', () => {
  it('sin lote confirmado llama anchorNow y bloquea con NOT_ANCHORED', async () => {
    const w = await world(0);
    w.located = null;
    blocked(await release(w), w, 'NOT_ANCHORED');
    assert.equal(w.anchorCalls, 1, 'anchorNow una vez');
  });

  it('raíz distinta del MEMO_HASH → ANCHOR_MISMATCH', async () => {
    const w = await world(0);
    w.memo = 'ab'.repeat(32);
    blocked(await release(w), w, 'ANCHOR_MISMATCH');
  });

  it('historial incompleto o con un anclaje sin lote → ANCHOR_MISMATCH', async () => {
    const incomplete = await world(0);
    incomplete.history = { complete: false };
    blocked(await release(incomplete), incomplete, 'ANCHOR_MISMATCH');
    const foreign = await world(0);
    foreign.history = { complete: true, extraRoot: 'cd'.repeat(32) };
    blocked(await release(foreign), foreign, 'ANCHOR_MISMATCH');
  });

  it('una hoja guardada alterada → ANCHOR_MISMATCH', async () => {
    const w = await world(0);
    const located = w.located;
    assert.ok(located);
    located.leaves[0] = { ...at(located.leaves, 0), rowHash: new Uint8Array(32) };
    blocked(await release(w), w, 'ANCHOR_MISMATCH');
  });
});

describe('compuerta: G5 y fail-closed', () => {
  it('dos pagos concurrentes: solo uno paga', async () => {
    const w = await world(0);
    const gate = gateFor(w);
    const results = await Promise.all([gate.requestRelease(w.snapshot.ref, intentFor(w)), gate.requestRelease(w.snapshot.ref, intentFor(w))]);
    assert.equal(results.filter((result) => result.ok).length, 1, 'un solo pago');
    assert.equal(w.log.filter((line) => line === 'submit').length, 1, 'un solo envío');
  });

  it('evidence cambió antes de enviar → libera la reserva y no envía', async () => {
    const w = await world(0);
    w.evidence = 'ee'.repeat(32);
    blocked(await release(w), w, 'EVIDENCE_MISMATCH');
    assert.equal(w.reserved.size, 0, 'reserva liberada');
  });

  it('tx FAILED → PAYMENT_FAILED y reserva liberada', async () => {
    const w = await world(0);
    w.submitStatus = 'FAILED';
    const result = await release(w);
    assert.deepEqual(rulesOf(result), ['PAYMENT_FAILED']);
    assert.equal(w.reserved.size, 0, 'reserva liberada');
  });

  it('resultado incierto (UNKNOWN, error o timeout de envío) bloquea el hito sin reintento', async () => {
    for (const status of ['UNKNOWN', new Error('RPC caído'), 'hang'] as const) {
      const w = await world(0);
      w.submitStatus = status;
      assert.deepEqual(rulesOf(await release(w, {}, 30)), ['PAYMENT_UNCERTAIN'], `envío ${String(status)}`);
      assert.ok(w.reserved.size > 0, 'la reserva se mantiene');
      w.submitStatus = 'SUCCESS';
      w.log.length = 0;
      blocked(await release(w, {}, 30), w, 'REPLAYED_RECEIPT');
    }
  });

  it('recordAction falla tras reservar → PAYMENT_UNCERTAIN, no envía y la reserva queda (huérfana)', async () => {
    const w = await world(0);
    w.recordError = new Error('BD caída');
    assert.deepEqual(rulesOf(await release(w)), ['PAYMENT_UNCERTAIN']);
    assert.ok(!w.log.includes('submit'), 'sin tx_hash guardado no se envía');
    assert.ok(w.reserved.size > 0, 'la reserva se mantiene: la resuelve resolve-reservation');
  });

  it('lectura que no responde, error de RPC o respuesta mal formada → GATE_UNAVAILABLE, no paga', async () => {
    for (const load of ['hang', new Error('RPC 503'), new Error('respuesta mal formada')] as const) {
      const w = await world(0);
      w.load = load;
      blocked(await release(w, {}, 30), w, 'GATE_UNAVAILABLE');
    }
  });
});
