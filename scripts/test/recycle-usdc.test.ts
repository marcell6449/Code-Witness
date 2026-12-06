// scripts/recycle-usdc.ts: devuelve USDC de testnet de las cuentas de demo a la tesorería de ensayo. Horizon inyectado.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Keypair, Networks, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import { parseRecycleArgs, planRecycle, recycleUsdc, type AccountView, type RecycleDeps } from '../lib/recycle.ts';

const ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
const supplier = Keypair.random();
const platform = Keypair.random();
const treasury = Keypair.random().publicKey();

function account(id: string, xlm: string, usdc: string | null, extra: Partial<AccountView> = {}): AccountView {
  const balances: AccountView['balances'] = [{ asset_type: 'native', balance: xlm, selling_liabilities: '0.0000000' }];
  if (usdc !== null) {
    balances.push({ asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: ISSUER, balance: usdc, limit: '922337203685.4775807',
      selling_liabilities: '0.0000000', buying_liabilities: '0.0000000', is_authorized: true });
  }
  return { id, sequence: '100', subentry_count: 1, num_sponsoring: 0, num_sponsored: 0, balances, ...extra };
}

interface Harness { deps: RecycleDeps; submitted: string[] }

function harness(accounts: AccountView[], overrides: Partial<RecycleDeps> = {}): Harness {
  const submitted: string[] = [];
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const deps: RecycleDeps = {
    loadAccount: async (id) => { const found = byId.get(id); if (!found) throw new Error('404'); return found; },
    submit: async (envelope) => { submitted.push(envelope); return { hash: `h${submitted.length}` }; },
    usdcIssuer: ISSUER, log: () => undefined, ...overrides,
  };
  return { deps, submitted };
}

const DEFAULT = [account(supplier.publicKey(), '100.0000000', '6.0000000'), account(platform.publicKey(), '50.0000000', '0.0000000'), account(treasury, '10.0000000', '1.0000000')];

describe('recycle-usdc: argumentos', () => {
  it('por defecto solo informa', () => {
    assert.deepEqual(parseRecycleArgs([]), { apply: false, to: null, keep: '0.0000000' });
  });

  it('acepta --apply, --to G… y --keep', () => {
    assert.deepEqual(parseRecycleArgs(['--apply', '--to', treasury, '--keep', '1']), { apply: true, to: treasury, keep: '1.0000000' });
  });

  it('rechaza un destino o un monto inválido', () => {
    assert.throws(() => parseRecycleArgs(['--to', 'GXYZ']), /BAD_ARGS/);
    assert.throws(() => parseRecycleArgs(['--keep=-1']), /BAD_ARGS/);
  });
});

describe('recycle-usdc: plan', () => {
  it('mueve todo el USDC de cada origen menos lo que se conserva; omite saldos en cero', async () => {
    const plan = await planRecycle([supplier.publicKey(), platform.publicKey()], treasury, '1.0000000', harness(DEFAULT).deps);
    assert.deepEqual(plan.map((p) => [p.from, p.amount, p.skip]), [[supplier.publicKey(), '5.0000000', null], [platform.publicKey(), '0.0000000', 'NOTHING_TO_SEND']]);
  });

  it('omite una cuenta que quedaría sin la reserva mínima de XLM', async () => {
    const poor = account(supplier.publicKey(), '1.0000050', '6.0000000', { subentry_count: 1 });
    const plan = await planRecycle([supplier.publicKey()], treasury, '0', harness([poor, DEFAULT[2] as AccountView]).deps);
    assert.equal(plan[0]?.skip, 'XLM_RESERVE', 'reserva (2+1)×0,5 = 1,5 XLM');
  });

  it('omite una cuenta sin trustline de USDC', async () => {
    const plan = await planRecycle([supplier.publicKey()], treasury, '0', harness([account(supplier.publicKey(), '100', null), DEFAULT[2] as AccountView]).deps);
    assert.equal(plan[0]?.skip, 'NO_TRUSTLINE');
  });

  it('falla si el destino no tiene trustline autorizada de USDC', async () => {
    await assert.rejects(planRecycle([supplier.publicKey()], treasury, '0', harness([DEFAULT[0] as AccountView, account(treasury, '10', null)]).deps), /DESTINATION_NO_TRUSTLINE/);
  });

  it('falla si el destino no tiene espacio bajo su límite', async () => {
    const full = account(treasury, '10', '1.0000000');
    const line = full.balances[1];
    if (line) line.limit = '2.0000000';
    await assert.rejects(planRecycle([supplier.publicKey()], treasury, '0', harness([DEFAULT[0] as AccountView, full]).deps), /DESTINATION_LIMIT/);
  });

  it('falla si el destino es uno de los orígenes', async () => {
    await assert.rejects(planRecycle([supplier.publicKey()], supplier.publicKey(), '0', harness(DEFAULT).deps), /SAME_ACCOUNT/);
  });
});

describe('recycle-usdc: ejecución', () => {
  it('sin --apply no envía nada', async () => {
    const h = harness(DEFAULT);
    const result = await recycleUsdc({ apply: false, to: treasury, keep: '0' }, [supplier, platform], h.deps);
    assert.equal(h.submitted.length, 0, 'modo informe');
    assert.equal(result.every((r) => r.hash === null), true, 'sin hashes');
  });

  it('con --apply envía un pago de USDC exacto por origen, firmado por ese origen', async () => {
    const h = harness(DEFAULT);
    const result = await recycleUsdc({ apply: true, to: treasury, keep: '0' }, [supplier, platform], h.deps);
    assert.equal(h.submitted.length, 1, 'solo SUPPLIER tiene saldo');
    const tx = TransactionBuilder.fromXDR(h.submitted[0] ?? '', Networks.TESTNET);
    assert.ok(tx instanceof Transaction, 'transacción v1');
    assert.equal(tx.source, supplier.publicKey(), 'origen');
    const [op] = tx.operations;
    assert.ok(op?.type === 'payment', 'pago');
    assert.deepEqual([op.destination, op.amount, op.asset.getCode(), op.asset.getIssuer()], [treasury, '6.0000000', 'USDC', ISSUER], 'pago exacto');
    assert.ok(supplier.verify(tx.hash(), tx.signatures[0]?.signature() ?? Buffer.alloc(0)), 'firma de SUPPLIER');
    assert.equal(result[0]?.hash, tx.hash().toString('hex'), 'hash de la tx enviada');
  });

  it('un fallo al enviar se informa y no se reintenta', async () => {
    let calls = 0;
    const h = harness(DEFAULT, { submit: async () => { calls += 1; throw new Error('timeout'); } });
    const result = await recycleUsdc({ apply: true, to: treasury, keep: '0' }, [supplier, platform], h.deps);
    assert.equal(calls, 1, 'un solo intento');
    assert.match(result[0]?.error ?? '', /timeout/, 'error informado');
  });
});
