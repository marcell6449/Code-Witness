// Fee-bump CAP-15 (CLAUDE.md §8): base = max(100, ceil((fee − resourceFee) / ops)); > 100000 se rechaza.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Account, Asset, Keypair, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { SponsorError } from '../src/sponsor/errors.ts';
import { feeBumpBase, wrapFeeBump } from '../src/sponsor/fee-bump.ts';
import { plain, readCoreFixture, rewrite, sign } from './sponsor-fixtures.ts';

const FUND = readCoreFixture('fund.xdr');
const control = Keypair.random();
const sponsor = Keypair.random();
const resourceFee = Number(plain(FUND).toEnvelope().v1().tx().ext().sorobanData().resourceFee().toString());
const withFee = (fee: number) => sign(rewrite(FUND, (tx) => { tx.fee(fee); }), control);

describe('feeBumpBase', () => {
  it('el XDR real de TW da la base mínima de 100 stroops', () => {
    assert.equal(feeBumpBase(plain(FUND)), 100n);
  });

  it('redondea hacia arriba la comisión de inclusión', () => {
    assert.equal(feeBumpBase(plain(withFee(resourceFee + 250))), 250n);
  });

  it('con varias operaciones divide y redondea hacia arriba: ceil(301 / 2) = 151', () => {
    const payment = Operation.payment({ destination: sponsor.publicKey(), asset: Asset.native(), amount: '1' });
    const tx = new TransactionBuilder(new Account(control.publicKey(), '1'), { fee: '150', networkPassphrase: Networks.TESTNET })
      .addOperation(payment).addOperation(payment).setTimeout(60).build();
    const envelope = rewrite(tx.toXDR(), (body) => { body.fee(301); });
    assert.equal(feeBumpBase(plain(envelope)), 151n);
  });

  it('nunca baja de 100', () => {
    assert.equal(feeBumpBase(plain(withFee(resourceFee + 10))), 100n);
  });

  it('acepta la frontera exacta de 100000', () => {
    assert.equal(feeBumpBase(plain(withFee(resourceFee + 100_000))), 100_000n);
  });

  it('rechaza una base sobre 100000', () => {
    assert.throws(() => feeBumpBase(plain(withFee(resourceFee + 100_001))), (e: unknown) => e instanceof SponsorError && e.code === 'FEE_TOO_HIGH');
  });

  it('rechaza una comisión total menor que resourceFee', () => {
    assert.throws(() => feeBumpBase(plain(withFee(resourceFee - 1))), (e: unknown) => e instanceof SponsorError && e.code === 'FEE_TOO_HIGH');
  });
});

describe('wrapFeeBump', () => {
  it('SPONSOR firma solo el sobre y la tx interna queda intacta', () => {
    const signed = sign(FUND, control);
    const { feeBump, innerHash } = wrapFeeBump(signed, sponsor);
    assert.equal(feeBump.feeSource, sponsor.publicKey());
    assert.equal(feeBump.signatures.length, 1);
    assert.ok(sponsor.verify(feeBump.hash(), feeBump.signatures[0]?.signature() ?? Buffer.alloc(0)), 'firma de SPONSOR válida');
    assert.equal(feeBump.innerTransaction.toXDR(), signed, 'tx interna sin cambios');
    assert.equal(innerHash, plain(signed).hash().toString('hex'));
  });

  it('la comisión del sobre es base × (ops + 1) + resourceFee', () => {
    const { feeBump } = wrapFeeBump(sign(withFee(resourceFee + 250), control), sponsor);
    assert.equal(BigInt(feeBump.fee), 250n * 2n + BigInt(resourceFee), 'base 250 con una operación');
  });
});
