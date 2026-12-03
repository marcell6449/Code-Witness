// El cliente contra respuestas reales grabadas, con la red inyectada.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { mockTw } from '@code-witness/contracts/mocks';
import { Keypair, Networks, TransactionBuilder } from '@stellar/stellar-sdk';
import { createTw, TwError } from '../src/index.ts';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8').trim();
const ESCROW = JSON.parse(read('./fixtures/get-escrow.json')) as { contractId: string; milestones: { receiver: string }[] };
const BALANCES: unknown = JSON.parse(read('./fixtures/escrow-balances.json'));
const SIGNED = signedFixture();
const HASH = Buffer.from(TransactionBuilder.fromXDR(SIGNED, Networks.TESTNET).hash()).toString('hex');

function signedFixture(): string {
  const tx = TransactionBuilder.fromXDR(read('../../core/test/fixtures/resolve-dispute.xdr'), Networks.TESTNET);
  tx.sign(Keypair.random());
  return tx.toXDR();
}

interface Sent { url: string; body: unknown; apiKey: string | null }

function client(respond: (url: string) => { status?: number; body: unknown }) {
  const sent: Sent[] = [];
  const fake: typeof fetch = async (input, init) => {
    const url = String(input);
    sent.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined, apiKey: new Headers(init?.headers).get('x-api-key') });
    const { status = 200, body } = respond(url);
    return new Response(JSON.stringify(body), { status });
  };
  return { tw: createTw({ baseUrl: 'https://tw.test', apiKey: 'clave-de-prueba', fetch: fake }), sent };
}

const reads = (escrow: unknown) => client((url) => ({ body: url.includes('escrow-balances') ? BALANCES : escrow }));

describe('getEscrow', () => {
  it('convierte la respuesta real a EscrowView', async () => {
    const view = await reads(ESCROW).tw.getEscrow(ESCROW.contractId);
    assert.equal(view.balance, '1.0000000', 'el saldo sale de escrow-balances');
    assert.deepEqual(view.milestones.map((m) => m.amount), ['0.3000000', '0.3000000', '0.4000000'], 'montos con 7 decimales');
    assert.equal(view.milestones[1]?.disputed, true, 'hito en disputa');
    assert.equal(view.milestones[2]?.approvedBy.length, 1, 'aprobación 1 de 2');
  });

  it('acepta saldos residuales de 1 stroop (1e-7) sin fallar por notación científica', async () => {
    const tiny = [{ address: ESCROW.contractId, balance: 0.0000001 }];
    const { tw } = client((url) => ({ body: url.includes('escrow-balances') ? tiny : ESCROW }));
    const view = await tw.getEscrow(ESCROW.contractId);
    assert.equal(view.balance, '0.0000001', '1 stroop formateado con 7 decimales');
  });

  it('falla si falta un campo del hito', async () => {
    const broken = { ...ESCROW, milestones: [{ ...ESCROW.milestones[0], released: undefined }] };
    await assert.rejects(reads(broken).tw.getEscrow(ESCROW.contractId), /released/, 'respuesta mal formada');
  });

  it('falla si approvals.target es 0 o falta un rol obligatorio', async () => {
    const first = ESCROW.milestones[0] as Record<string, unknown>;
    const badTarget = { ...ESCROW, milestones: [{ ...first, approvals: { ...(first['approvals'] as Record<string, unknown>), target: 0 } }] };
    await assert.rejects(reads(badTarget).tw.getEscrow(ESCROW.contractId), TwError, 'approvals.target < 1 rechazado');
    const badRoles = { ...ESCROW, roles: { approvers: ['G1'] } };
    await assert.rejects(reads(badRoles).tw.getEscrow(ESCROW.contractId), TwError, 'roles incompletos rechazados');
  });

  it('falla si la respuesta es de otro contrato', async () => {
    await assert.rejects(reads({ ...ESCROW, contractId: 'C' }).tw.getEscrow(ESCROW.contractId), TwError, 'contrato distinto');
  });

  it('propaga el código del error HTTP', async () => {
    const { tw } = client(() => ({ status: 404, body: { code: 'ESCROW_NOT_FOUND' } }));
    await assert.rejects(tw.getEscrow(ESCROW.contractId), /ESCROW_NOT_FOUND/, 'código de Problem Details');
  });
});

describe('construcción de transacciones', () => {
  it('buildResolveDispute envía la ruta y el cuerpo de la API v2', async () => {
    const { tw, sent } = client(() => ({ body: { unsignedXdr: 'AAAA' } }));
    const result = await tw.buildResolveDispute('CID', 1, 'GRES', [{ address: 'GA', amount: '0.1000000' }]);
    assert.deepEqual(result, { unsignedXdr: 'AAAA' }, 'XDR devuelto');
    assert.equal(sent[0]?.url, 'https://tw.test/escrow/multi-release/v2/resolve-dispute', 'ruta');
    assert.deepEqual(sent[0]?.body, { contractId: 'CID', disputeResolver: 'GRES', milestoneIndexes: [1], distributions: [{ address: 'GA', amount: 0.1 }] }, 'cuerpo');
    assert.equal(sent[0]?.apiKey, 'clave-de-prueba', 'cabecera x-api-key');
  });

  it('buildDispute rechaza un motivo de más de 500 caracteres sin llamar a la API', async () => {
    const { tw, sent } = client(() => ({ body: {} }));
    await assert.rejects(tw.buildDispute('CID', 1, 'G', 'x'.repeat(501)), /TW_REASON_TOO_LONG/, 'límite de la API');
    assert.equal(sent.length, 0, 'no hubo llamada');
  });
});

describe('submit', () => {
  it('es SUCCESS solo con el código y el hash propios', async () => {
    const { tw } = client(() => ({ body: { code: 'STELLAR_TX_SUBMITTED', txHash: HASH } }));
    assert.deepEqual(await tw.submit(SIGNED), { hash: HASH, status: 'SUCCESS' }, 'envío confirmado');
  });

  it('es UNKNOWN si el servidor devuelve otro hash', async () => {
    const { tw } = client(() => ({ body: { code: 'STELLAR_TX_SUBMITTED', txHash: 'ff' } }));
    assert.equal((await tw.submit(SIGNED)).status, 'UNKNOWN', 'hash ajeno');
  });

  it('es UNKNOWN ante un error del servidor', async () => {
    const { tw } = client(() => ({ status: 500, body: {} }));
    assert.deepEqual(await tw.submit(SIGNED), { hash: HASH, status: 'UNKNOWN' }, 'conserva el hash para consultarlo');
  });

  it('es UNKNOWN si la red falla', async () => {
    const { tw } = client(() => { throw new Error('timeout'); });
    assert.equal((await tw.submit(SIGNED)).status, 'UNKNOWN', 'sin respuesta');
  });

  it('es FAILED cuando el rechazo garantiza que no se envió', async () => {
    const { tw } = client(() => ({ status: 400, body: { code: 'STELLAR_TX_FEE_BUMP_REJECTED' } }));
    assert.equal((await tw.submit(SIGNED)).status, 'FAILED', 'rechazo previo al envío');
  });
});

describe('mockTw', () => {
  it('cubre resolve-dispute', async () => {
    assert.deepEqual(await mockTw().buildResolveDispute('c', 0, 's', []), { unsignedXdr: 'mock' }, 'doble completo');
  });
});
