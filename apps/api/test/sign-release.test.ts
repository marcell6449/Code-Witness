// G5: AGENT solo firma el approve-and-release del hito que pasó la compuerta (compuerta, §7). Sin base de datos.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { describe, it } from 'node:test';
import { Account, Asset, Keypair, Networks, Operation, StrKey, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import { signRelease } from '../src/gate/sign-release.ts';
import { releaseEnvelope } from './release-xdr.ts';

const agent = Keypair.random();
const ref = { escrowId: StrKey.encodeContract(randomBytes(32)), milestoneIndex: 0 };
const nowSeconds = () => Math.floor(Date.now() / 1000);
const envelope = (contractId = ref.escrowId, milestoneIndexes = [0]) => releaseEnvelope({ contractId, signer: agent.publicKey(), milestoneIndexes });

describe('firma de approve-and-release', () => {
  it('firma con AGENT el XDR del hito pedido y devuelve su hash', () => {
    const signed = signRelease(envelope(), ref, agent, nowSeconds());
    const tx = new Transaction(signed.signedXdr, Networks.TESTNET);
    const [signature, ...others] = tx.signatures;
    assert.equal(others.length, 0, 'una sola firma');
    assert.ok(signature !== undefined && agent.verify(tx.hash(), signature.signature()), 'firma de AGENT');
    assert.equal(signed.txHash, tx.hash().toString('hex'), 'hash de la tx firmada');
  });

  it('no firma un pago de XLM de AGENT', () => {
    const payment = new TransactionBuilder(new Account(agent.publicKey(), '1'), { fee: '100', networkPassphrase: Networks.TESTNET })
      .addOperation(Operation.payment({ destination: Keypair.random().publicKey(), asset: Asset.native(), amount: '5000' }))
      .setTimeout(180).build().toXDR();
    assert.throws(() => signRelease(payment, ref, agent, nowSeconds()), /approve-and-release rechazado \(V3\)/, 'rechazo antes de firmar');
  });

  it('no firma la liberación de otro escrow', () => {
    const other = envelope(StrKey.encodeContract(randomBytes(32)));
    assert.throws(() => signRelease(other, ref, agent, nowSeconds()), /approve-and-release rechazado \(V4\)/, 'contrato ajeno');
  });

  it('no firma la liberación de otros hitos', () => {
    assert.throws(() => signRelease(envelope(ref.escrowId, [0, 1]), ref, agent, nowSeconds()), /approve-and-release rechazado \(V5\)/, 'hito de más');
  });
});
