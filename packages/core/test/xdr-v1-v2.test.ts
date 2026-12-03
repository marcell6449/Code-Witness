// V1 (sobre) y V2 (cabecera) sobre XDR reales de fund y approve, y el guard con Horizon simulado.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Keypair, Networks, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { checkTransaction, createXdrGuard, type ChainState, type XdrCheck, type XdrExpected } from '../src/index.ts';
import {
  at, approveExpected, chainFor, fundExpected, hostOperation, plainTransaction, readFixture, recorded, rewriteTx as rewrite,
  WITHIN_LIFETIME_SECONDS,
} from './fixtures.ts';

const FUND = readFixture('fund.xdr');
const APPROVE = readFixture('approve.xdr');
const FUND_CHAIN = chainFor('fund.xdr');
const MAX_TIME = Number(plainTransaction(FUND).timeBounds?.maxTime);

function rejected(check: XdrCheck, layer: string, detail: RegExp): void {
  assert.ok(!check.ok, 'debía rechazarse');
  assert.equal(check.layer, layer, `capa del rechazo: ${check.detail}`);
  assert.match(check.detail, detail, 'motivo del rechazo');
}

const fund = (envelope: string, chain: ChainState = FUND_CHAIN): XdrCheck => checkTransaction(envelope, fundExpected(), chain);

const timeBounds = (minTime: number, maxTime: number) =>
  new xdr.TimeBounds({ minTime: xdr.Uint64.fromString(String(minTime)), maxTime: xdr.Uint64.fromString(String(maxTime)) });

const withFees = (fee: number, resourceFee: number) => rewrite(FUND, (tx) => {
  tx.fee(fee);
  tx.ext().sorobanData().resourceFee(xdr.Int64.fromString(String(resourceFee)));
});

describe('V1 sobre', () => {
  it('acepta fund y approve reales e indica las capas cubiertas', () => {
    const results = [fund(FUND), checkTransaction(APPROVE, approveExpected(), chainFor('approve.xdr'))];
    assert.deepEqual(results.map((check) => (check.ok ? check.summary['layers'] : check.detail)), ['V1-V6', 'V1-V6'], 'XDR reales');
  });

  it('rechaza un sobre ya firmado', () => {
    const tx = TransactionBuilder.fromXDR(FUND, Networks.TESTNET);
    tx.sign(Keypair.random());
    rejected(fund(tx.toXDR()), 'V1', /ya trae firmas/);
  });

  it('rechaza un sobre fee-bump', () => {
    const inner = plainTransaction(FUND);
    const bump = TransactionBuilder.buildFeeBumpTransaction(Keypair.random(), '200', inner, Networks.TESTNET);
    rejected(fund(bump.toXDR()), 'V1', /no es una transacción v1/);
  });

  it('rechaza texto que no es XDR', () => {
    rejected(fund('AAAA'), 'V1', /no decodificable/);
  });
});

describe('V2 cabecera', () => {
  it('rechaza otro origen', () => {
    const other = Keypair.fromPublicKey(recorded().auditor).rawPublicKey();
    rejected(fund(rewrite(FUND, (tx) => tx.sourceAccount(xdr.MuxedAccount.keyTypeEd25519(other)))), 'V2', /origen/);
  });

  it('rechaza una secuencia que no es la de Horizon + 1', () => {
    rejected(fund(FUND, { ...FUND_CHAIN, accountSequence: FUND_CHAIN.accountSequence + 1n }), 'V2', /secuencia/);
  });

  it('rechaza approve con la secuencia de otra transacción', () => {
    rejected(checkTransaction(APPROVE, approveExpected(), FUND_CHAIN), 'V2', /secuencia/);
  });

  it('rechaza un memo', () => {
    rejected(fund(rewrite(FUND, (tx) => tx.memo(xdr.Memo.memoText('pago')))), 'V2', /memo/);
  });

  it('rechaza una transacción sin ventana de tiempo', () => {
    rejected(fund(rewrite(FUND, (tx) => tx.cond(xdr.Preconditions.precondNone()))), 'V2', /ventana de tiempo/);
  });

  it('rechaza precondiciones extra (ledger bounds)', () => {
    const extra = new xdr.PreconditionsV2({
      timeBounds: timeBounds(0, MAX_TIME), ledgerBounds: new xdr.LedgerBounds({ minLedger: 0, maxLedger: 1 }), minSeqNum: null,
      minSeqAge: xdr.Uint64.fromString('0'), minSeqLedgerGap: 0, extraSigners: [],
    });
    rejected(fund(rewrite(FUND, (tx) => tx.cond(xdr.Preconditions.precondV2(extra)))), 'V2', /ventana de tiempo/);
  });

  it('rechaza minTime', () => {
    rejected(fund(rewrite(FUND, (tx) => tx.cond(xdr.Preconditions.precondTime(timeBounds(1, MAX_TIME))))), 'V2', /minTime/);
  });

  it('rechaza una transacción sin maxTime', () => {
    rejected(fund(rewrite(FUND, (tx) => tx.cond(xdr.Preconditions.precondTime(timeBounds(0, 0))))), 'V2', /maxTime ausente/);
  });

  it('rechaza una transacción vencida', () => {
    rejected(fund(FUND, { ...FUND_CHAIN, nowSeconds: MAX_TIME }), 'V2', /vencido/);
  });

  it('rechaza un maxTime a más de 5 minutos (más margen de reloj)', () => {
    rejected(fund(FUND, { ...FUND_CHAIN, nowSeconds: MAX_TIME - 331 }), 'V2', /demasiado lejano/);
  });

  it('acepta el límite exacto de 5 minutos más el margen', () => {
    assert.ok(fund(FUND, { ...FUND_CHAIN, nowSeconds: MAX_TIME - 330 }).ok, 'borde incluido');
  });

  it('rechaza una comisión de inclusión sobre el tope', () => {
    rejected(fund(withFees(275_550 + 10_001, 275_550)), 'V2', /inclusión/);
  });

  it('rechaza un resourceFee sobre el tope', () => {
    rejected(fund(withFees(2_000_101, 2_000_001)), 'V2', /resourceFee/);
  });

  it('rechaza una comisión menor que el resourceFee', () => {
    rejected(fund(withFees(100, 275_550)), 'V2', /inclusión/);
  });

  it('rechaza una transacción sin sorobanData', () => {
    rejected(fund(rewrite(FUND, (tx) => tx.ext(new xdr.TransactionExt(0)))), 'V2', /sorobanData/);
  });

  it('acepta los topes exactos', () => {
    assert.ok(fund(withFees(2_010_000, 2_000_000)).ok, 'bordes incluidos');
  });
});

describe('V3 operación', () => {
  it('rechaza una segunda operación', () => {
    rejected(fund(rewrite(FUND, (tx) => tx.operations([at(tx.operations(), 0), at(tx.operations(), 0)]))), 'V3', /una sola operación/);
  });

  it('rechaza una función de host que no es invokeContract (subida de wasm)', () => {
    const upload = xdr.HostFunction.hostFunctionTypeUploadContractWasm(Buffer.alloc(32));
    rejected(fund(rewrite(FUND, (tx) => hostOperation(tx).hostFunction(upload))), 'V3', /no es invokeContract/);
  });

  it('rechaza una operación con otro origen', () => {
    const other = xdr.MuxedAccount.keyTypeEd25519(Keypair.random().rawPublicKey());
    rejected(fund(rewrite(FUND, (tx) => at(tx.operations(), 0).sourceAccount(other))), 'V3', /otro origen/);
  });
});

describe('createXdrGuard', () => {
  const horizon = (status: number, body: unknown) => {
    const urls: string[] = [];
    const fake: typeof fetch = async (input) => {
      urls.push(String(input));
      return new Response(JSON.stringify(body), { status });
    };
    return { urls, guard: createXdrGuard({ fetch: fake, nowSeconds: () => WITHIN_LIFETIME_SECONDS }) };
  };
  const expected: XdrExpected = fundExpected();

  it('lee la secuencia de la tesorería en Horizon y acepta el XDR real', async () => {
    const { urls, guard } = horizon(200, { sequence: String(FUND_CHAIN.accountSequence) });
    assert.ok((await guard.validateXdr(FUND, expected)).ok, 'XDR aceptado');
    assert.deepEqual(urls, [`${expected.horizonUrl}/accounts/${expected.treasury}`], 'consulta propia del navegador');
  });

  it('rechaza si Horizon falla', async () => {
    rejected(await horizon(404, {}).guard.validateXdr(FUND, expected), 'V2', /404/);
  });

  it('rechaza si Horizon devuelve una secuencia inválida', async () => {
    rejected(await horizon(200, { sequence: 12 }).guard.validateXdr(FUND, expected), 'V2', /secuencia inválida/);
  });

  it('rechaza si la red no responde', async () => {
    const guard = createXdrGuard({ fetch: async () => { throw new Error('sin red'); } });
    rejected(await guard.validateXdr(FUND, expected), 'V2', /sin red/);
  });

  it('no valida firmados hasta tener V10', async () => {
    rejected(await createXdrGuard().validateSigned(FUND, FUND, expected), 'V10', /no implementada/);
  });
});
