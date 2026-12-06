// Reserva huérfana (G5 sin fila en escrow_actions): solo se libera con prueba de no inclusión y vencimiento.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { Address, Networks, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import { ORPHAN_MIN_AGE_SECONDS, decideOrphan, scanAgentPayments, type OrphanEvidence } from '../lib/orphan-reservation.ts';

const RESERVED = 1_000_000;
const LATER = RESERVED + ORPHAN_MIN_AGE_SECONDS + 1;
const base: OrphanEvidence = { reservedAt: RESERVED, released: false, rpcCloseTime: LATER, scan: { status: 'complete', horizonClosedAt: LATER, unexplained: [] } };

describe('decideOrphan', () => {
  it('sin pago en la red y vencida la ventana en RPC y Horizon → libera', () => {
    assert.equal(decideOrphan(base).action, 'release', 'prueba completa');
  });

  it('hito liberado on-chain → consume, aunque falte todo lo demás', () => {
    assert.equal(decideOrphan({ ...base, released: true, rpcCloseTime: null, scan: { status: 'error' } }).action, 'consume', 'ya se pagó');
  });

  const keeps: [string, Partial<OrphanEvidence>][] = [
    ['no se pudo leer el escrow', { released: null }],
    ['RPC sin respuesta', { rpcCloseTime: null }],
    ['Horizon sin respuesta', { scan: { status: 'error' } }],
    ['historial de AGENT sin agotar', { scan: { status: 'incomplete' } }],
    ['ledger de RPC dentro de la ventana', { rpcCloseTime: RESERVED + ORPHAN_MIN_AGE_SECONDS }],
    ['Horizon atrasado', { scan: { status: 'complete', horizonClosedAt: RESERVED + 5, unexplained: [] } }],
    ['una tx de AGENT sin explicar', { scan: { status: 'complete', horizonClosedAt: LATER, unexplained: ['ab'.repeat(32)] } }],
  ];
  for (const [name, change] of keeps) {
    it(`${name} → el bloqueo sigue`, () => {
      assert.equal(decideOrphan({ ...base, ...change }).action, 'keep', name);
    });
  }

  it('la ventana supera el maxTime de TW (~300 s, E8) con holgura', () => {
    assert.ok(ORPHAN_MIN_AGE_SECONDS >= 600, 'al menos el doble del maxTime');
  });
});

const AGENT = 'GAGENT';
const HORIZON = 'https://horizon.example';
const iso = (seconds: number): string => new Date(seconds * 1000).toISOString();
const row = (hash: string, at: number, change: object = {}) => ({ hash, source_account: AGENT, successful: true, created_at: iso(at), ...change });
const page = (records: unknown[], next = `${HORIZON}/next`) => ({ _embedded: { records }, _links: { next: { href: next } } });

function fetcher(pages: unknown[], root: unknown = { history_latest_ledger_closed_at: iso(LATER) }): typeof fetch {
  const queue = [...pages];
  return (async (input: string | URL | Request) => {
    const body = String(input) === HORIZON ? root : queue.shift();
    return body === undefined ? new Response('', { status: 500 }) : new Response(JSON.stringify(body));
  }) as typeof fetch;
}

const scan = (pages: unknown[], known: string[] = [], root?: unknown) =>
  scanAgentPayments({ horizonUrl: HORIZON, agent: AGENT, since: RESERVED, known: new Set(known), fetcher: fetcher(pages, root) });

describe('scanAgentPayments', () => {
  it('lista las tx exitosas de AGENT posteriores a la reserva que no están registradas', async () => {
    const records = [row('nueva', RESERVED + 10), row('registrada', RESERVED + 5), row('ajena', RESERVED + 4, { source_account: 'GOTRO' }),
      row('fallida', RESERVED + 3, { successful: false }), row('vieja', RESERVED - 3600)];
    assert.deepEqual(await scan([page(records)], ['registrada']), { status: 'complete', horizonClosedAt: LATER, unexplained: ['nueva'] }, 'solo la inexplicada');
  });

  it('pagina hasta agotar el historial', async () => {
    const full = Array.from({ length: 200 }, (_, i) => row(`h${i}`, RESERVED + 500, { source_account: 'GOTRO' }));
    assert.deepEqual(await scan([page(full), page([row('al-fondo', RESERVED + 1)])]), { status: 'complete', horizonClosedAt: LATER, unexplained: ['al-fondo'] }, 'segunda página');
  });

  it('más de 5 páginas sin llegar a la reserva → incompleto', async () => {
    const full = Array.from({ length: 200 }, (_, i) => row(`h${i}`, RESERVED + 500, { source_account: 'GOTRO' }));
    assert.equal((await scan(Array.from({ length: 6 }, () => page(full)))).status, 'incomplete', 'fail-closed');
  });

  const broken: [string, unknown[], unknown?][] = [
    ['página con error HTTP', []],
    ['respuesta sin records', [{}]],
    ['fila mal formada', [page([{ hash: 'x' }])]],
    ['enlace de la página siguiente a otro host', [page(Array.from({ length: 200 }, () => row('h', RESERVED + 1)), 'https://otro.example/next')]],
    ['raíz de Horizon sin fecha de ledger', [page([])], {}],
  ];
  for (const [name, pages, root] of broken) {
    it(`${name} → error`, async () => {
      assert.equal((await scan(pages, [], root)).status, 'error', name);
    });
  }
});

describe('supuesto del escaneo', () => {
  it('en el XDR real de approve-and-release el firmante del pago (AGENT) es la cuenta origen', () => {
    const file = new URL('../../packages/core/test/fixtures/rehearsal/approve-and-release-1.xdr', import.meta.url);
    const tx = TransactionBuilder.fromXDR(readFileSync(file, 'utf8').trim(), Networks.TESTNET);
    assert.ok(tx instanceof Transaction, 'transacción v1, sin fee-bump');
    const [operation] = tx.operations;
    assert.ok(operation?.type === 'invokeHostFunction', 'invocación de contrato');
    const args = operation.func.invokeContract().args();
    const addresses = args.filter((arg) => arg.switch().name === 'scvAddress').map((arg) => Address.fromScVal(arg).toString());
    assert.ok(addresses.includes(tx.source), 'el signer de la invocación es el origen');
    const credentials = (operation.auth ?? []).map((entry) => entry.credentials().switch().name);
    assert.ok(credentials.every((name) => name === 'sorobanCredentialsSourceAccount'), 'auth de cuenta origen (E8)');
  });
});
